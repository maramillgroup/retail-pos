"""Обновление магазина с b1.15 на новую сборку (483, ADR-0063): настоящие сервер учёта и серверы ПК, старые и новые.
Запуск: python3 upgrade_pc.py <старый retail-server> <новый retail-server> <папка>."""
import json, os, re, subprocess, sys, time, urllib.request, urllib.error, uuid
OLD, NEW, DIR = sys.argv[1:4]
CENTRAL = "http://127.0.0.1:8080"
bad = []

def http(method, url, body=None, headers=None):
    req = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode(), headers={"content-type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            t = r.read(); return r.status, json.loads(t) if t else None
    except urllib.error.HTTPError as e:
        t = e.read().decode(errors="replace")
        return e.code, t
    except Exception as e:
        return 0, str(e)

def sql(url, q):
    r = subprocess.run(["psql", url, "-X", "-At", "-F", "|", "-c", q], capture_output=True, text=True)
    if r.returncode: raise SystemExit(r.stderr)
    return r.stdout.strip()

def check(what, ok, fact=""):
    print(("  да   " if ok else "  НЕТ  ") + what + (f" — {fact}" if fact != "" else ""), flush=True)
    if not ok: bad.append(what)

class Central:
    p = None
    def start(self, exe):
        self.log = open(f"{DIR}/central.log", "a")
        self.p = subprocess.Popen([exe, "serve"], stdout=self.log, stderr=self.log)
        for _ in range(60):
            if http("GET", CENTRAL + "/api/v1/core/health")[0] == 200: return
            time.sleep(0.5)
        raise SystemExit("сервер учёта не запустился")
    def stop(self):
        self.p.terminate(); self.p.wait()
central = Central()
DB = os.environ["MIGRATE_DATABASE_URL"]

class Pc:
    def __init__(self, name, seed=None, device_name=None):
        self.name, self.dir, self.p, self.last = name, f"{DIR}/{name}", None, None
        os.makedirs(self.dir, exist_ok=True)
        if seed is None:
            t = subprocess.run([OLD, "seed-demo", f"{name}@up.test", "--goods"], capture_output=True, text=True)
            if t.returncode: raise SystemExit(t.stderr)
            seed = {"email": f"{name}@up.test", "password": re.search(r"пароль (.+)", t.stdout)[1].strip(), "pin": re.search(r"PIN для входа (\d{4})", t.stdout)[1]}
        self.seed = seed
        self.register(device_name or "Касса")
    def register(self, device_name):
        st, b = http("POST", CENTRAL + "/api/v1/auth/devices/register", {"email": self.seed["email"], "password": self.seed["password"], "device_name": device_name, "platform": "windows", "app_version": "1.15.0"})
        assert st == 200, b
        self.token = b["device_token"]
    def start(self, exe):
        f = open(f"{self.dir}/log", "a"); mark = f"--- {time.time()}"
        f.write(mark + "\n"); f.flush()
        self.p = subprocess.Popen([exe, "local", "--data", f"{self.dir}/data"], stdin=subprocess.PIPE, stdout=f, stderr=f)
        for _ in range(240):
            m = re.search(r"RETAIL_LOCAL_LISTEN (\d+)", open(f"{self.dir}/log").read().split(mark)[1])
            if m: self.url = f"http://127.0.0.1:{m[1]}"; break
            if self.p.poll() is not None: raise SystemExit(f"{self.name}: сервер ПК не запустился\n" + open(f"{self.dir}/log").read()[-3000:])
            time.sleep(0.5)
        else: raise SystemExit(f"{self.name}: сервер ПК не ответил")
        port = open(f"{self.dir}/data/pg-data/postmaster.pid").read().split("\n")[3]
        self.db = f"postgres://retail_owner:{json.load(open(f'{self.dir}/data/secrets.json'))['owner']}@127.0.0.1:{port}/retail"
    def stop(self):
        self.p.stdin.close(); self.p.wait(timeout=60)
    def link(self):
        st, b = http("POST", self.url + "/api/v1/sync/local/bootstrap", {"upstream": CENTRAL, "device_token": self.token})
        check(f"{self.name}: связан с сервером", st == 200, "" if st == 200 else b)
    def login(self):
        h = {"x-device-token": self.token}
        uid = sql(self.db, "SELECT id FROM users WHERE first_name LIKE 'Дарья%' LIMIT 1")
        st, b = http("POST", self.url + "/api/v1/auth/login/pin", {"user_id": uid, "pin": self.seed["pin"]}, h)
        assert st == 200, (self.name, st, b)
        self.auth = {"authorization": "Bearer " + b["session_token"]}
    def number(self): return int(sql(self.db, "SELECT d.number FROM sync_state s JOIN devices d ON d.id = s.device_id"))
    def central_number(self): return int(sql(DB, f"SELECT number FROM devices WHERE id = '{sql(self.db, 'SELECT device_id FROM sync_state')}'"))
    def shift(self):
        st, b = http("POST", self.url + "/api/v1/pos/shifts/open", {"cash_start": 0}, self.auth)
        return st, b
    def sell(self, what, expect=True):
        sku, price = sql(self.db, "SELECT s.id, p.sale_price FROM stock_balances b JOIN skus s ON s.id = b.sku_id JOIN products p ON p.id = s.product_id WHERE b.qty > 1 ORDER BY b.qty DESC, s.id LIMIT 1").split("|")
        cid = str(uuid.uuid4())
        st, b = http("POST", self.url + "/api/v1/pos/checks", {"id": cid, "lines": [{"sku_id": sku, "qty": 1}], "payments": [{"method": "card", "amount": int(price), "cash_given": None}]}, self.auth)
        fact = f"чек № {b['number']}" if st == 200 else f"{st}: {b}"
        if expect: check(f"{self.name}: {what}", st == 200, fact)
        else: print(f"  —    {self.name}: {what} — {fact}", flush=True)
        self.last = cid if st == 200 else None
        return b["number"] if st == 200 else None
    def synced(self, secs=150):
        for _ in range(secs):
            left = int(sql(self.db, "SELECT count(*) FROM sync_log"))
            there = self.last is None or sql(DB, f"SELECT count(*) FROM pos_checks WHERE id = '{self.last}'") == "1"
            if left == 0 and there: break
            time.sleep(1)
        check(f"{self.name}: всё отправлено, чек на сервере", left == 0 and there, f"осталось строк {left}; {sql(self.db, 'SELECT last_error FROM sync_state')}")
    def waits(self, secs=30):
        """Сервер старше программы: чек ждёт на компьютере (483а)."""
        time.sleep(secs)
        there = sql(DB, f"SELECT count(*) FROM pos_checks WHERE id = '{self.last}'")
        left = int(sql(self.db, "SELECT count(*) FROM sync_log"))
        old = sql(self.db, "SELECT server_old FROM sync_state")
        check(f"{self.name}: чек ждёт обновления сервера", there == "0" and left > 0 and old == "t", f"на сервере {there}, ждёт строк {left}, server_old={old}")
    def same(self):
        for _ in range(60):
            n, c = self.number(), self.central_number()
            if n == c and n > 0: break
            time.sleep(1)
        check(f"{self.name}: номер компьютера как на сервере", n == c and n > 0, f"на ПК {n}, на сервере {c}")
        q = "SELECT coalesce(string_agg(sku_id || ':' || qty, ',' ORDER BY sku_id), '') FROM stock_balances"
        t = sql(self.db, "SELECT tenant_id FROM sync_state")
        a, b = sql(self.db, q), sql(DB, q + f" WHERE tenant_id = '{t}'")
        check(f"{self.name}: остатки на ПК и на сервере равны", a == b)

print("== b1.15: сервер и компьютеры", flush=True)
subprocess.run([OLD, "migrate"], check=True)
central.start(OLD)
online, offline, early, idle = Pc("online"), Pc("offline"), Pc("early"), Pc("idle")
idle2 = Pc("idle2", idle.seed, "Вторая касса")   # второй компьютер того же магазина
for pc in (online, offline, early, idle, idle2):
    pc.start(OLD); pc.link(); pc.login()
for pc in (online, offline, early):
    st, b = pc.shift(); assert st == 200, b
    pc.sell("продажа в b1.15"); pc.synced(); 
for pc in (online, offline, early, idle, idle2): pc.stop()

print("== компьютер обновлён раньше сервера (сервер b1.15)", flush=True)
early.start(NEW); early.login(); time.sleep(20)
early.sell("продажа на новой программе при сервере b1.15"); early.waits()
print("  номер:", early.number())
fresh = Pc("fresh", None)
fresh.start(NEW); fresh.link(); fresh.login()
print("  номер нового компьютера при сервере b1.15:", fresh.number(), "смена:", fresh.shift()[0])
fresh.sell("новый компьютер при сервере b1.15"); fresh.waits()

print("== сервер обновлён", flush=True)
central.stop()
subprocess.run([NEW, "migrate"], check=True)
central.start(NEW)
early.synced(); early.same(); early.sell("продажа после обновления сервера"); early.synced(); early.same()
for _ in range(90):
    if fresh.number() > 0: break
    time.sleep(1)
fresh.synced(); fresh.same()
fresh.sell("новый компьютер после обновления сервера"); fresh.synced(); fresh.same()

print("== компьютер обновлён, связь есть", flush=True)
online.start(NEW); online.login(); online.sell("продажа сразу после обновления"); online.synced(); online.same()

print("== компьютер обновлён, связи нет", flush=True)
central.stop()
offline.start(NEW); offline.login()
offline.sell("продажа без связи сразу после обновления"); offline.sell("вторая продажа без связи")
idle.start(NEW); idle.login(); check("idle: смена без связи", idle.shift()[0] == 200); idle.sell("первая в жизни продажа — без связи")
central.start(NEW)
offline.synced(); offline.same(); idle.synced(); idle.same()

print("== два компьютера одного магазина", flush=True)
idle2.start(NEW); idle2.login(); idle2.synced(); idle2.same(); idle.same()
check("номера двух компьютеров разные", idle.number() != idle2.number(), f"{idle.number()} и {idle2.number()}")

print("== повторная регистрация на уже связанной базе", flush=True)
online.register("Касса заново"); online.link(); online.login()
online.sell("продажа после повторной регистрации, смена прежняя"); online.synced(); online.same()
for pc in (online, offline, early, idle, idle2, fresh): pc.stop()
central.stop()
print("ИТОГ:", "ошибок нет" if not bad else f"ошибок {len(bad)}: " + "; ".join(bad))
sys.exit(1 if bad else 0)
