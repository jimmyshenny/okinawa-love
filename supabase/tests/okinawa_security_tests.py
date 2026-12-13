"""在本機模擬的 Supabase 上，用 4 個假帳號 + 未登入，實際測試沖繩同步的 RLS 與權限。
執行前：先跑家庭小窩的 supabase_shim.sql 與全部 phase*.sql，再跑 okinawa_sync.sql（兩次）。
用法：python3 okinawa_security_tests.py <資料庫名稱>
"""
import subprocess, sys

DB = sys.argv[1] if len(sys.argv) > 1 else "t1"
S = "11111111-1111-1111-1111-111111111111"  # Shenny
J = "22222222-2222-2222-2222-222222222222"  # Jimmy（同一個家）
X = "33333333-3333-3333-3333-333333333333"  # 其他家的人
Y = "44444444-4444-4444-4444-444444444444"  # 還沒加入任何家的帳號


def run(sql, user=None, role="authenticated"):
    pre = ""
    if role:
        pre = f"set role {role};"
        if user:
            pre += f"select set_config('request.jwt.claim.sub', '{user}', false) is null;"
    p = subprocess.run(
        ["psql", "-h", "/tmp", "-p", "54329", "-U", "postgres", "-d", DB, "-tA", "-q", "-v", "ON_ERROR_STOP=1", "-c", pre + sql],
        capture_output=True, text=True,
    )
    lines = [l for l in p.stdout.strip().splitlines() if l]
    if user and lines and lines[0] == "f":
        lines = lines[1:]
    return p.returncode, (lines[-1] if lines else ""), p.stderr.strip()


results = []


def check(name, ok, detail=""):
    results.append((name, ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


def expect_error(name, sql, user, needle="", role="authenticated"):
    code, out, err = run(sql, user, role)
    check(name, code != 0 and needle.lower() in err.lower(), err or out)


def expect_value(name, sql, user, value, role="authenticated"):
    code, out, err = run(sql, user, role)
    check(name, code == 0 and out == str(value), err or f"got {out!r}, want {value!r}")


# ---------- 準備：兩個家庭 ----------
run(f"insert into auth.users(id,email,raw_user_meta_data) values ('{S}','s@x.com','{{}}'),('{J}','j@x.com','{{}}'),('{X}','x@x.com','{{}}'),('{Y}','y@x.com','{{}}') on conflict do nothing", role=None)
_, HID, _ = run(f"select household_id from public.household_members where user_id='{S}'", role=None)
if not HID:
    _, HID, _ = run("select public.create_household('Jimmy & Shenny')", S)
    _, CODE, _ = run(f"select code from public.create_invitation('{HID}')", S)
    run(f"select public.accept_invitation('{CODE}')", J)
_, HIDX, _ = run(f"select household_id from public.household_members where user_id='{X}'", role=None)
if not HIDX:
    _, HIDX, _ = run("select public.create_household('Other home')", X)

E = "public.okinawa_entries"
UPSERT = (f"insert into {E} (household_id,key,item_id,value,deleted) values ('{{h}}','{{k}}','{{i}}','{{v}}',false) "
          f"on conflict (household_id,key,item_id) do update set value=excluded.value, deleted=excluded.deleted, "
          f"household_id=excluded.household_id, key=excluded.key, item_id=excluded.item_id returning updated_by")

def upsert(h, k, i, v):
    return UPSERT.format(h=h, k=k, i=i, v=v)

# ---------- 新增與讀取 ----------
expect_value("本人可以新增日記", upsert(HID, "journal", "3", '{"text":"day3"}'), S, S)
expect_value("另一半看得到", f"select value->>'text' from {E} where key='journal' and item_id='3'", J, "day3")
expect_value("其他家的人看不到", f"select count(*) from {E} where household_id='{HID}'", X, 0)
expect_value("沒加入家庭的人看不到", f"select count(*) from {E}", Y, 0)
expect_error("未登入不能讀", f"select count(*) from {E}", None, "permission denied", role="anon")
expect_error("未登入不能寫", upsert(HID, "journal", "9", "{}"), None, "permission denied", role="anon")

# ---------- 跨家庭與冒名 ----------
expect_error("其他家不能寫進我們家", upsert(HID, "notes", "x1", '{"t":"hack"}'), X, "row-level security")
expect_error("沒加入家庭的人不能寫", upsert(HID, "notes", "y1", '{"t":"hack"}'), Y, "row-level security")
expect_error("其他家用 upsert 覆蓋我們的資料會被擋", upsert(HID, "journal", "3", '{"text":"hacked"}'), X, "row-level security")
expect_value("覆蓋失敗後內容不變", f"select value->>'text' from {E} where key='journal' and item_id='3'", S, "day3")
expect_value("其他家 update 影響 0 筆", f"with u as (update {E} set value='{{}}' where household_id='{HID}' returning 1) select count(*) from u", X, 0)
expect_error("不能自己填建立者", f"insert into {E} (household_id,key,item_id,value,created_by) values ('{HID}','notes','n1','{{}}','{J}')", S, "permission denied")
expect_error("不能自己填更新時間", f"insert into {E} (household_id,key,item_id,value,updated_at) values ('{HID}','notes','n2','{{}}','2000-01-01')", S, "permission denied")
expect_error("不能自己填更新者", f"update {E} set updated_by='{S}' where key='journal'", J, "permission denied")

# ---------- 另一半更新 ----------
expect_value("另一半可以更新同一筆（記錄更新者）", upsert(HID, "journal", "3", '{"text":"by J"}'), J, J)
expect_value("建立者維持原本的人", f"select created_by from {E} where key='journal' and item_id='3'", S, S)
expect_error("不能把資料搬到別的家", f"update {E} set household_id='{HIDX}' where key='journal' and item_id='3'", S, "")
expect_error("識別欄位不能改", f"update {E} set item_id='4' where key='journal' and item_id='3'", S, "identity cannot change")
expect_error("不能真的刪除（只能標記）", f"delete from {E} where key='journal'", S, "permission denied")
expect_value("標記刪除會清空內容", f"with u as (update {E} set deleted=true where key='journal' and item_id='3' returning value is null) select * from u", S, "t")

# ---------- 欄位檢查 ----------
expect_error("不接受未知的資料種類", upsert(HID, "evil", "1", "{}"), S, "okinawa_entries_key_check")
expect_error("項目代碼太長會被擋", upsert(HID, "notes", "x" * 201, "{}"), S, "okinawa_entries_item_check")
expect_error("單筆資料太大會被擋", f"insert into {E} (household_id,key,item_id,value) values ('{HID}','notes','big', jsonb_build_object('t', (select string_agg(md5(g::text), '') from generate_series(1,3000) g)))", S, "okinawa_entries_size_check")

# ---------- 照片 Storage ----------
O = "storage.objects"
def put(path):
    return f"insert into {O} (bucket_id,name) values ('okinawa-photos','{path}') returning 1"

expect_value("照片 bucket 不公開", "select public from storage.buckets where id='okinawa-photos'", None, "f", role=None)
expect_value("本人可以上傳照片", put(f"{HID}/ph-abc.jpg"), S, 1)
expect_value("另一半看得到照片", f"select count(*) from {O} where bucket_id='okinawa-photos' and name='{HID}/ph-abc.jpg'", J, 1)
expect_value("其他家看不到照片", f"select count(*) from {O} where bucket_id='okinawa-photos'", X, 0)
expect_value("沒加入家庭的人看不到照片", f"select count(*) from {O} where bucket_id='okinawa-photos'", Y, 0)
expect_error("其他家不能上傳到我們家", put(f"{HID}/ph-x.jpg"), X, "row-level security")
expect_error("路徑多一層會被擋", put(f"{HID}/a/b.jpg"), S, "row-level security")
expect_error("路徑有 .. 會被擋", put(f"{HID}/..jpg"), S, "row-level security")
expect_error("不是圖片副檔名會被擋", put(f"{HID}/ph.exe"), S, "row-level security")
expect_error("第一層不是家庭代碼會被擋", put("abc/ph.jpg"), S, "row-level security")
expect_value("其他家刪不掉我們的照片", f"with d as (delete from {O} where bucket_id='okinawa-photos' returning 1) select count(*) from d", X, 0)
expect_value("另一半可以換掉照片", f"with u as (update {O} set name=name where bucket_id='okinawa-photos' and name='{HID}/ph-abc.jpg' returning 1) select count(*) from u", J, 1)
expect_value("本人可以刪除照片", f"with d as (delete from {O} where bucket_id='okinawa-photos' and name='{HID}/ph-abc.jpg' returning 1) select count(*) from d", S, 1)
expect_error("未登入不能執行路徑檢查函式", "select public.can_access_okinawa_path('x/y.jpg')", None, "permission denied", role="anon")

passed = sum(1 for _, ok in results if ok)
print(f"\n{passed}/{len(results)} PASS")
sys.exit(0 if passed == len(results) else 1)
