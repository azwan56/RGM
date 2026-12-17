import os
import tempfile
import time
import jwt
import pytest
from unittest.mock import MagicMock, patch
from fastapi.testclient import TestClient
import utils.garmin_adapter as garmin_mod
from utils.garmin_adapter import GarminAdapter, HAS_GARMINCONNECT, remove_cached_garmin_tokens
import garminconnect.client as gc_client

def test_garminconnect_patch_applied():
    """Verify garminconnect client has been properly patched with CN support."""
    if not HAS_GARMINCONNECT:
        pytest.skip("garminconnect not installed")

    assert getattr(gc_client, "_rgm_cn_patched", False) is True

def test_garmin_adapter_error_formatting():
    """Verify error messages are formatted clearly for users."""
    msg1 = GarminAdapter._format_error("ACCOUNT_LOCKED generalLoginAccountLocked", "garmin.cn")
    assert "锁定" in msg1

    msg2 = GarminAdapter._format_error("429 rate limit exceeded", "garmin.cn")
    assert "频繁" in msg2

    msg3 = GarminAdapter._format_error("401 Unauthorized (Invalid Username or Password)", "garmin.cn")
    assert "中国版 (garmin.cn)" in msg3

    msg4 = GarminAdapter._format_error("Portal login failed (non-JSON): HTTP 403", "garmin.cn")
    assert "中国版 (garmin.cn)" in msg4

def test_garmin_adapter_domain_parsing():
    """Verify domain initialization flags."""
    adapter_cn = GarminAdapter("user@test.com", "pass", "garmin.cn")
    assert adapter_cn.is_cn is True
    assert adapter_cn.domain == "garmin.cn"

    adapter_com = GarminAdapter("user@test.com", "pass", "garmin.com")
    assert adapter_com.is_cn is False
    assert adapter_com.domain == "garmin.com"

def test_garmin_adapter_cn_token_url():
    """Verify that Client uses domain-aware diauth URL."""
    if not HAS_GARMINCONNECT:
        pytest.skip("garminconnect not installed")

    client = gc_client.Client(domain="garmin.cn")
    with patch.object(client, "_http_post") as mock_post:
        mock_resp = MagicMock()
        mock_resp.ok = True
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "access_token": "dummy.eyJzdWIiOiIxMjMifQ.sig",
            "refresh_token": "dummy_refresh",
        }
        mock_post.return_value = mock_resp

        client._exchange_service_ticket("ST-123-ticket", service_url="https://mobile.integration.garmin.com/gcm/ios")

        # Verify that the URL posted to is diauth.garmin.cn and client_id is IOS
        assert mock_post.called
        call_url = mock_post.call_args[0][0]
        assert "diauth.garmin.cn" in call_url
        call_data = mock_post.call_args[1]["data"]
        assert call_data["client_id"] == "GARMIN_CONNECT_MOBILE_IOS_DI"
        assert client.di_token == "dummy.eyJzdWIiOiIxMjMifQ.sig"


def test_refresh_di_token_uses_domain_url_and_handles_429():
    """Verify patched _refresh_di_token targets diauth.garmin.cn / .com and raises on 429."""
    if not HAS_GARMINCONNECT:
        pytest.skip("garminconnect not installed")

    for domain in ("garmin.cn", "garmin.com"):
        client = gc_client.Client(domain=domain)
        client.di_token = "old.eyJzdWIiOiIxMjMifQ.sig"
        client.di_refresh_token = "old_refresh"
        client.di_client_id = "GARMIN_CONNECT_MOBILE_IOS_DI"

        with patch.object(client, "_http_post") as mock_post:
            mock_resp = MagicMock()
            mock_resp.ok = True
            mock_resp.status_code = 200
            mock_resp.json.return_value = {
                "access_token": "new.eyJzdWIiOiIxMjMifQ.sig",
                "refresh_token": "new_refresh",
            }
            mock_post.return_value = mock_resp

            client._refresh_di_token()
            assert mock_post.called
            assert f"diauth.{domain}" in mock_post.call_args[0][0]
            assert client.di_token == "new.eyJzdWIiOiIxMjMifQ.sig"
            assert client.di_refresh_token == "new_refresh"

    client_429 = gc_client.Client(domain="garmin.cn")
    client_429.di_token = "old.eyJzdWIiOiIxMjMifQ.sig"
    client_429.di_refresh_token = "old_refresh"
    client_429.di_client_id = "GARMIN_CONNECT_MOBILE_IOS_DI"
    with patch.object(client_429, "_http_post") as mock_post:
        resp_429 = MagicMock()
        resp_429.ok = False
        resp_429.status_code = 429
        resp_429.text = "Too Many Requests"
        mock_post.return_value = resp_429
        with pytest.raises(gc_client.GarminConnectTooManyRequestsError):
            client_429._refresh_di_token()


def test_patched_client_login_stops_after_two_429s():
    """Verify patched Client.login aborts after 2 consecutive 429s without hitting portal."""
    if not HAS_GARMINCONNECT:
        pytest.skip("garminconnect not installed")

    client = gc_client.Client(domain="garmin.com")
    calls = []

    def fail_429(name):
        calls.append(name)
        raise gc_client.GarminConnectTooManyRequestsError(f"{name} 429")

    with (
        patch.object(gc_client, "HAS_CFFI", True),
        patch.object(client, "_mobile_login_cffi", side_effect=lambda *a: fail_429("mobile+cffi")),
        patch.object(client, "_widget_web_login", side_effect=lambda *a: fail_429("widget+cffi")),
        patch.object(client, "_portal_web_login_cffi", side_effect=lambda *a: fail_429("portal+cffi")),
    ):
        with pytest.raises(gc_client.GarminConnectTooManyRequestsError):
            client.login("runner@example.com", "secret", return_on_mfa=True)

    assert calls == ["mobile+cffi", "widget+cffi"]


def test_login_preserves_token_on_429_and_504_but_purges_on_401(monkeypatch):
    """Cached token must NOT be deleted on 429 or 504, only on token invalidity (e.g. 401)."""
    if not HAS_GARMINCONNECT:
        pytest.skip("garminconnect not installed")

    email = f"preserve_{int(time.time() * 1000)}@garmin.cn"
    adapter = GarminAdapter(email, "secret", domain="garmin.cn")
    with open(adapter.token_path, "w", encoding="utf-8") as f:
        f.write('{"di_token": "cached", "di_refresh_token": "r", "di_client_id": "GARMIN_CONNECT_MOBILE_IOS_DI"}')

    monkeypatch.setattr(garmin_mod, "HAS_GARMINCONNECT", True)

    try:
        # 1. Transient 504 keeps token file and does not re-login with password
        seen_tokenstores = []

        class Fake504Garmin:
            def __init__(self, *a, **kw):
                self.client = MagicMock()

            def login(self, tokenstore=None):
                seen_tokenstores.append(tokenstore)
                raise Exception("API Error 504 - origin_gateway_timeout")

        monkeypatch.setattr(garmin_mod, "Garmin", Fake504Garmin)
        assert adapter.login(use_token=True) is False
        assert os.path.exists(adapter.token_path)
        assert seen_tokenstores == [adapter.token_path]

        # 2. 429 keeps token file and saves rate_limit block (never purging token)
        class Fake429Garmin:
            def __init__(self, *a, **kw):
                self.client = MagicMock()

            def login(self, tokenstore=None):
                seen_tokenstores.append(tokenstore)
                raise Exception("Too many login attempts. Please wait a few minutes before trying again.")

        monkeypatch.setattr(garmin_mod, "Garmin", Fake429Garmin)
        assert adapter.login(use_token=True) is False
        assert os.path.exists(adapter.token_path)
        assert "频繁" in (adapter.last_error or "")
        assert seen_tokenstores == [adapter.token_path, adapter.token_path]

        # Clear rate_limit block to test 401 purge
        adapter._clear_auth_blocked()
        seen_tokenstores.clear()

        # 3. 401 on cached token purges stale token and retries once with use_token=False
        class Fake401ThenOkGarmin:
            def __init__(self, *a, **kw):
                self.client = MagicMock()

            def login(self, tokenstore=None):
                seen_tokenstores.append(tokenstore)
                if tokenstore is not None:
                    raise Exception("401 Unauthorized: expired token")
                return None, None

        monkeypatch.setattr(garmin_mod, "Garmin", Fake401ThenOkGarmin)
        assert adapter.login(use_token=True) is True
        assert seen_tokenstores == [adapter.token_path, None]
    finally:
        remove_cached_garmin_tokens(email)


def test_rate_limit_error_formatting_and_scheduler_classification():
    """Rate limit phrases in English & Chinese map to rate_limit and 2h scheduler backoff."""
    from scheduler.tasks import _classify_backoff_seconds

    for phrase in (
        "Too many login attempts. Please wait a few minutes before trying again.",
        "短时间内多次登录，请稍后再试",
        "429 Too Many Requests",
    ):
        assert GarminAdapter._classify_block_reason(phrase) == "rate_limit"
        formatted = GarminAdapter._format_error(phrase, "garmin.com")
        assert "频繁" in formatted or "多次登录" in formatted
        assert _classify_backoff_seconds(formatted, 1) == (7200, True)

    assert _classify_backoff_seconds("佳明官方安全风控拦截（尝试过于频繁）", 1) == (7200, True)


@pytest.fixture()
def auth_sync_env():
    fd, tmp_db = tempfile.mkstemp(suffix="_rgm_garmin_fix.db")
    os.close(fd)
    import utils.local_store as ls
    import routers.auth as auth_router

    old_env = os.environ.get("RGM_DB_PATH")
    old_ls_db = ls.DB_PATH
    os.environ["RGM_DB_PATH"] = tmp_db
    ls.DB_PATH = tmp_db
    ls.init_db()
    with auth_router._PENDING_LOCK:
        auth_router.PENDING_MFA_ADAPTERS.clear()

    from main import app
    client = TestClient(app)
    yield client, ls.LocalStore, auth_router
    with auth_router._PENDING_LOCK:
        auth_router.PENDING_MFA_ADAPTERS.clear()
    if old_env is not None:
        os.environ["RGM_DB_PATH"] = old_env
    else:
        os.environ.pop("RGM_DB_PATH", None)
    ls.DB_PATH = old_ls_db
    try:
        os.remove(tmp_db)
    except OSError:
        pass


def test_bind_garmin_no_double_fallback_and_device_login_skips_sso(auth_sync_env, monkeypatch):
    """bind_garmin must not create second alt_adapter after attempted_alt_region=True or rate_limit;
    device_login skips Garmin SSO for already-connected users even if UI sends garmin.cn."""
    client, LocalStore, auth_router = auth_sync_env
    from utils.encryption import encrypt_string

    uid = "u_wx_garmin_nodup"
    LocalStore.upsert_profile(uid, {"display_name": "测试跑友"})
    from config import settings
    user_token = jwt.encode(
        {"sub": uid, "uid": uid, "aud": "authenticated", "exp": int(time.time()) + 3600},
        settings.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )

    created_adapters = []

    class FakeAlreadyAttemptedAdapter:
        def __init__(self, email, password, domain="garmin.cn"):
            created_adapters.append(domain)
            self.email = email
            self.password = password
            self.domain = domain
            self.needs_mfa = False
            self.attempted_alt_region = False
            self.last_error = ""
            self.token_path = f"/tmp/nonexistent_{int(time.time()*1000)}.json"
            self.auth_blocked_path = f"{self.token_path}.blocked.json"

        def login(self, use_token=False):
            self.attempted_alt_region = True
            self.last_error = "佳明账号或密码错误"
            return False

    with (
        patch("routers.auth.HAS_GARMINCONNECT", True),
        patch("routers.auth.GarminAdapter", FakeAlreadyAttemptedAdapter),
    ):
        res = client.post(
            "/api/auth/garmin/bind",
            headers={"Authorization": f"Bearer {user_token}"},
            json={
                "uid": uid,
                "email": "double_check@example.com",
                "password": "wrong",
                "domain": "garmin.cn",
            },
        )
        assert res.status_code == 400
        assert created_adapters == ["garmin.cn"]

    # Also test rate-limit last_error prevents alt_adapter even if attempted_alt_region is False
    created_adapters.clear()

    class FakeRateLimitedAdapter(FakeAlreadyAttemptedAdapter):
        def login(self, use_token=False):
            self.attempted_alt_region = False
            self.last_error = "佳明官方安全风控拦截（短时间内多次登录）"
            return False

    with (
        patch("routers.auth.HAS_GARMINCONNECT", True),
        patch("routers.auth.GarminAdapter", FakeRateLimitedAdapter),
    ):
        res_rl = client.post(
            "/api/auth/garmin/bind",
            headers={"Authorization": f"Bearer {user_token}"},
            json={
                "uid": uid,
                "email": "ratelimited@example.com",
                "password": "pw",
                "domain": "garmin.cn",
            },
        )
        assert res_rl.status_code == 400
        assert created_adapters == ["garmin.cn"]

    # Test device_login skips SSO and adopts saved garmin.com domain
    saved_uid = "u_garmin_saved_global"
    LocalStore.upsert_profile(
        saved_uid,
        {
            "display_name": "海外佳明跑者",
            "garmin_connected": 1,
            "garmin_email": "global_saved@example.com",
            "garmin_encrypted_password": encrypt_string("SavedSecret123"),
            "garmin_domain": "garmin.com",
        },
    )

    sso_called = []

    class FailIfSsoCalledAdapter:
        def __init__(self, *a, **kw):
            sso_called.append(a)
            raise AssertionError("Garmin SSO must NOT be called for already-bound device_login!")

    with (
        patch("routers.auth.HAS_GARMINCONNECT", True),
        patch("routers.auth.GarminAdapter", FailIfSsoCalledAdapter),
    ):
        dl_res = client.post(
            "/api/auth/device-login",
            json={
                "brand": "garmin",
                "account": "global_saved@example.com",
                "password": "SavedSecret123",
                "domain": "garmin.cn",  # UI default cn should still adopt saved garmin.com
            },
        )
        assert dl_res.status_code == 200, dl_res.text
        assert dl_res.json()["user"]["id"] == saved_uid
        assert dl_res.json()["garmin_domain"] == "garmin.com"
        assert sso_called == []


def test_sync_single_user_persists_corrected_garmin_domain(auth_sync_env):
    """When GarminAdapter falls back from garmin.cn to garmin.com, sync_single_user persists garmin_domain."""
    _, LocalStore, _ = auth_sync_env
    from utils.encryption import encrypt_string
    import routers.sync as sync_router

    uid = "u_sync_domain_fix"
    LocalStore.upsert_profile(
        uid,
        {
            "display_name": "误区用户",
            "garmin_connected": 1,
            "garmin_email": "wrong_region@example.com",
            "garmin_encrypted_password": encrypt_string("Pass1234"),
            "garmin_domain": "garmin.cn",
        },
    )

    class FakeAutoSwitchAdapter:
        def __init__(self, email, password, domain="garmin.cn"):
            self.email = email
            self.password = password
            self.domain = domain
            self._login_failed = False
            self.auth_blocked = False
            self.needs_mfa = False
            self.last_error = None

        def fetch_user_profile_info(self):
            # Simulate login auto-switching domain to garmin.com
            self.domain = "garmin.com"
            return {"display_name": "误区用户"}

        def fetch_activities_by_date(self, start_date="2026-01-01"):
            return []

        def fetch_recent_activities(self, limit=100):
            return []

        def fetch_daily_health_metrics(self, d):
            return {}

    with patch("routers.sync.GarminAdapter", FakeAutoSwitchAdapter):
        res = sync_router.sync_single_user(uid)

    assert res["success"] is True
    updated = LocalStore.get_profile(uid)
    assert updated["garmin_domain"] == "garmin.com"


def test_cloud_run_relay_app_health_and_secret_auth(monkeypatch):
    """Verify deploy/garmin-relay/main.py /health and X-Relay-Secret enforcement."""
    import importlib.util

    relay_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "deploy", "garmin-relay", "main.py")
    )
    spec = importlib.util.spec_from_file_location("garmin_relay_main", relay_path)
    relay_mod = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(relay_mod)

        monkeypatch.setenv("GARMIN_RELAY_SECRET", "top_secret_relay_key")
        client = TestClient(relay_mod.app)

        h_res = client.get("/health")
        assert h_res.status_code == 200
        assert h_res.json()["status"] == "ok"

        no_sec = client.post(
            "/v1/garmin/login",
            json={"email": "a@example.com", "password": "pw", "domain": "garmin.com"},
        )
        assert no_sec.status_code == 403

        bad_sec = client.post(
            "/v1/garmin/login",
            headers={"X-Relay-Secret": "wrong_secret"},
            json={"email": "a@example.com", "password": "pw", "domain": "garmin.com"},
        )
        assert bad_sec.status_code == 403
    finally:
        # Importing deploy/garmin-relay/main.py overwrites gc_client patches in the shared process;
        # restore garmin_adapter's backend patch before remaining backend tests run.
        if HAS_GARMINCONNECT:
            gc_client._rgm_cn_patched = False
            garmin_mod._patch_garminconnect()


def test_garmin_adapter_global_uses_cloud_run_relay_while_cn_stays_direct(monkeypatch):
    """garmin.com uses Cloud Run relay (login + MFA + refresh); garmin.cn never calls relay."""
    if not HAS_GARMINCONNECT:
        pytest.skip("garminconnect not installed")

    import json

    monkeypatch.setenv("GARMIN_GLOBAL_RELAY_URL", "https://relay.example.run.app")
    monkeypatch.setenv("GARMIN_GLOBAL_RELAY_SECRET", "relay_test_secret")

    sample_tokens = json.dumps(
        {
            "di_token": "relay.eyJzdWIiOiIxMjMifQ.sig",
            "di_refresh_token": "relay_refresh_1",
            "di_client_id": "GARMIN_CONNECT_MOBILE_IOS_DI",
        }
    )

    email_global = f"relay_global_{int(time.time() * 1000)}@example.com"
    email_cn = f"relay_cn_{int(time.time() * 1000)}@example.com"

    try:
        # 1. garmin.com login succeeds via relay without calling Garmin.login
        relay_calls = []

        def fake_post(path, payload, domain="garmin.com", timeout=50):
            relay_calls.append((path, domain))
            if path == "/v1/garmin/login":
                return {
                    "status": "ok",
                    "tokens_json": sample_tokens,
                    "display_name": "RelayRunner",
                    "full_name": "Relay Runner",
                    "domain": "garmin.com",
                }
            return None

        monkeypatch.setattr(garmin_mod, "_post_global_relay", fake_post)
        with patch.object(garmin_mod.Garmin, "login", side_effect=AssertionError("Direct Garmin.login must NOT be called")):
            adapter = GarminAdapter(email_global, "pw", domain="garmin.com")
            assert adapter.login(use_token=False) is True
            assert os.path.exists(adapter.token_path)
            assert adapter.client.display_name == "RelayRunner"
            assert adapter.client.client.di_token == "relay.eyJzdWIiOiIxMjMifQ.sig"
            assert relay_calls == [("/v1/garmin/login", "garmin.com")]

        # 2. garmin.cn NEVER calls relay even when relay env is configured
        relay_calls.clear()
        with patch.object(garmin_mod.Garmin, "login", return_value=(None, None)) as direct_cn_login:
            adapter_cn = GarminAdapter(email_cn, "pw", domain="garmin.cn")
            assert adapter_cn.login(use_token=False) is True
            assert direct_cn_login.called
            assert relay_calls == []

        # 3. garmin.com MFA flow via relay (needs_mfa -> complete_mfa)
        remove_cached_garmin_tokens(email_global)

        def fake_post_mfa(path, payload, domain="garmin.com", timeout=50):
            if path == "/v1/garmin/login":
                return {"status": "needs_mfa", "mfa_session_id": "mfa_sess_abc", "domain": "garmin.com"}
            if path == "/v1/garmin/mfa":
                assert payload["mfa_session_id"] == "mfa_sess_abc"
                assert payload["mfa_code"] == "123456"
                return {
                    "status": "ok",
                    "tokens_json": sample_tokens,
                    "display_name": "MfaRelayRunner",
                    "full_name": "MFA Relay",
                    "domain": "garmin.com",
                }
            return None

        monkeypatch.setattr(garmin_mod, "_post_global_relay", fake_post_mfa)
        adapter_mfa = GarminAdapter(email_global, "pw", domain="garmin.com")
        assert adapter_mfa.login(use_token=False) is False
        assert adapter_mfa.needs_mfa is True
        assert getattr(adapter_mfa, "client", None) is not None
        assert adapter_mfa.complete_mfa("123456") is True
        assert adapter_mfa.needs_mfa is False
        assert os.path.exists(adapter_mfa.token_path)
        assert adapter_mfa.client.display_name == "MfaRelayRunner"

        # 4. Fallback rules: None/rate_limit -> falls back to direct; auth(401) -> skips direct on garmin.com & goes to CN
        remove_cached_garmin_tokens(email_global)
        monkeypatch.setattr(garmin_mod, "_post_global_relay", lambda *a, **kw: None)
        with patch.object(garmin_mod.Garmin, "login", return_value=(None, None)) as direct_fb:
            adapter_fb = GarminAdapter(email_global, "pw", domain="garmin.com")
            assert adapter_fb.login(use_token=False) is True
            assert direct_fb.called

        monkeypatch.setattr(
            garmin_mod,
            "_post_global_relay",
            lambda *a, **kw: {"status": "error", "error_type": "rate_limit", "error": "429"},
        )
        with patch.object(garmin_mod.Garmin, "login", return_value=(None, None)) as direct_rl_fb:
            adapter_rl = GarminAdapter(email_global, "pw", domain="garmin.com")
            assert adapter_rl.login(use_token=False) is True
            assert direct_rl_fb.called

        remove_cached_garmin_tokens(email_global)
        monkeypatch.setattr(
            garmin_mod,
            "_post_global_relay",
            lambda *a, **kw: {"status": "error", "error_type": "auth", "error": "401 Unauthorized"},
        )
        direct_domains = []

        def fake_direct_login(self, tokenstore=None):
            direct_domains.append("cn" if self.is_cn else "com")
            return None, None

        with patch.object(garmin_mod.Garmin, "login", fake_direct_login):
            adapter_auth = GarminAdapter(email_global, "pw", domain="garmin.com")
            assert adapter_auth.login(use_token=False) is True
            assert direct_domains == ["cn"]

        # 5. _refresh_di_token uses relay for garmin.com and direct diauth.garmin.cn for garmin.cn
        refreshed_tokens = json.dumps(
            {
                "di_token": "refreshed.eyJzdWIiOiIxMjMifQ.sig",
                "di_refresh_token": "refreshed_rt",
                "di_client_id": "GARMIN_CONNECT_MOBILE_IOS_DI",
            }
        )
        monkeypatch.setattr(
            garmin_mod,
            "_post_global_relay",
            lambda path, payload, domain="garmin.com", timeout=50: {
                "status": "ok",
                "tokens_json": refreshed_tokens,
                "domain": domain,
            },
        )
        c_global = gc_client.Client(domain="garmin.com")
        c_global.di_token = "old.eyJzdWIiOiIxMjMifQ.sig"
        c_global.di_refresh_token = "old_rt"
        c_global.di_client_id = "GARMIN_CONNECT_MOBILE_IOS_DI"
        with patch.object(c_global, "_http_post", side_effect=AssertionError("Direct refresh must NOT be called for global")):
            c_global._refresh_di_token()
            assert c_global.di_token == "refreshed.eyJzdWIiOiIxMjMifQ.sig"
            assert c_global.di_refresh_token == "refreshed_rt"

        c_cn = gc_client.Client(domain="garmin.cn")
        c_cn.di_token = "old.eyJzdWIiOiIxMjMifQ.sig"
        c_cn.di_refresh_token = "old_rt"
        c_cn.di_client_id = "GARMIN_CONNECT_MOBILE_IOS_DI"
        with patch.object(c_cn, "_http_post") as cn_http:
            resp_cn = MagicMock()
            resp_cn.ok = True
            resp_cn.status_code = 200
            resp_cn.json.return_value = {
                "access_token": "cn_new.eyJzdWIiOiIxMjMifQ.sig",
                "refresh_token": "cn_rt_new",
            }
            cn_http.return_value = resp_cn
            c_cn._refresh_di_token()
            assert "diauth.garmin.cn" in cn_http.call_args[0][0]
            assert c_cn.di_token == "cn_new.eyJzdWIiOiIxMjMifQ.sig"
    finally:
        remove_cached_garmin_tokens(email_global)
        remove_cached_garmin_tokens(email_cn)


def test_403_waf_classified_as_temporary_cooldown_and_cached_auth_state(auth_sync_env):
    """HTTP 403 / portal login failed triggers temporary waf_blocked cooldown, not permanent bad_credentials, and dashboard exposes garmin_needs_reauth."""
    import json
    client, LocalStore, _auth_router = auth_sync_env
    ts = int(time.time() * 1000)
    email = f"waf_check_{ts}@example.com"
    uid = f"u_garmin_waf_{ts}"

    try:
        # 1. Classification checks
        assert GarminAdapter._classify_block_reason("HTTP 403 Forbidden") == "waf_blocked"
        assert GarminAdapter._classify_block_reason("Portal login failed on Edge") == "waf_blocked"
        assert GarminAdapter._classify_block_reason("401 Unauthorized") == "bad_credentials"

        # 2. Cached auth state checks: fresh waf_blocked -> is_blocked=True, needs_reauth=False
        adapter = GarminAdapter(email, "secret", domain="garmin.com")
        adapter._save_auth_blocked("waf_blocked", "HTTP 403 WAF")
        st_waf = GarminAdapter.get_cached_auth_state(email, "garmin.com")
        assert st_waf["is_blocked"] is True
        assert st_waf["needs_reauth"] is False
        assert st_waf["reason"] == "waf_blocked"

        # Expired waf_blocked (>1800s ago) auto-clears
        with open(adapter.auth_blocked_path, "r+", encoding="utf-8") as f:
            raw = json.load(f)
            raw["blocked_at"] = time.time() - 2000
            f.seek(0)
            json.dump(raw, f)
            f.truncate()
        st_expired = GarminAdapter.get_cached_auth_state(email, "garmin.com")
        assert st_expired["is_blocked"] is False
        assert st_expired["needs_reauth"] is False
        assert not os.path.exists(adapter.auth_blocked_path)

        # Persistent bad_credentials -> needs_reauth=True & dashboard surfaces warning
        adapter._save_auth_blocked("bad_credentials", "佳明账号或密码错误")
        st_bad = GarminAdapter.get_cached_auth_state(email, "garmin.com")
        assert st_bad["is_blocked"] is True
        assert st_bad["needs_reauth"] is True
        assert st_bad["reason"] == "bad_credentials"

        LocalStore.upsert_profile(uid, {
            "display_name": "WAF检查跑友",
            "garmin_connected": 1,
            "garmin_email": email,
            "garmin_domain": "garmin.com",
            "garmin_last_sync_at": "2026-12-08T04:39:34Z",
        })
        import jwt as pyjwt
        from config import settings
        token = pyjwt.encode(
            {"sub": uid, "uid": uid, "aud": "authenticated", "exp": int(time.time()) + 3600},
            settings.SUPABASE_JWT_SECRET,
            algorithm="HS256",
        )
        res = client.get(f"/api/miniapp/dashboard/{uid}", headers={"Authorization": f"Bearer {token}"})
        assert res.status_code == 200
        body = res.json()
        assert body["user"]["garmin_needs_reauth"] is True
        assert body["user"]["garmin_auth_reason"] == "bad_credentials"
        assert "佳明同步已中断" in (body["today_health"].get("recovery_data_warning") or "")
        assert body["today_health"].get("sync_auth_blocked") is True
    finally:
        remove_cached_garmin_tokens(email)



