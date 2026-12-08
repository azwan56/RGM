"""
Dedicated Cloud Run Auth Relay for Garmin International (garmin.com).
Performs Garmin SSO login, MFA completion, and DI token refresh from Cloud Run egress IP,
returning only OAuth tokens/metadata to the primary CN backend without persisting credentials.
"""

import hmac
import json
import logging
import os
import secrets
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from garminconnect import Garmin
import garminconnect.client as gc_client

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("garmin_relay")

app = FastAPI(title="RGM Garmin Global Auth Relay", version="1.0.0")

_MFA_LOCK = threading.Lock()
_MFA_SESSIONS: Dict[str, Dict[str, Any]] = {}
_MFA_TTL_SEC = 300
_MFA_MAX_ENTRIES = 64


def _patch_garminconnect_relay() -> None:
    """Apply domain-aware DI exchange/refresh and 2-strike 429 cutoff hardening."""
    if getattr(gc_client, "_rgm_relay_patched", False):
        return

    gc_client.MOBILE_IMPERSONATIONS = ("safari_ios",)
    gc_client.PORTAL_IMPERSONATIONS = ("chrome120", "safari")
    gc_client.WIDGET_DELAY_MIN_S = 1.2
    gc_client.WIDGET_DELAY_MAX_S = 2.2
    gc_client.LOGIN_DELAY_MIN_S = 2.0
    gc_client.LOGIN_DELAY_MAX_S = 3.5

    def patched_exchange(self, ticket: str, service_url: str | None = None) -> None:
        svc_url = service_url or getattr(
            self, "_mobile_sso_service_url", f"https://mobile.integration.{self.domain}/gcm/android"
        )
        di_token_url = getattr(
            self, "_di_token_url", f"https://diauth.{self.domain}/di-oauth2-service/oauth/token"
        )
        di_grant_type = "https://connectapi.garmin.com/di-oauth2-service/oauth/grant/service_ticket"

        client_ids = list(gc_client.DI_CLIENT_IDS)
        if "ios" in (svc_url or "").lower():
            client_ids.sort(key=lambda cid: 0 if "IOS" in cid else 1)
        else:
            client_ids.sort(key=lambda cid: 0 if "ANDROID" in cid else 1)

        di_token = None
        di_refresh = None
        di_client_id = None
        last_err = None

        for client_id in client_ids:
            try:
                r = self._http_post(
                    di_token_url,
                    headers=gc_client._native_headers(
                        {
                            "Authorization": gc_client._build_basic_auth(client_id),
                            "Accept": "application/json,text/html;q=0.9,*/*;q=0.8",
                            "Content-Type": "application/x-www-form-urlencoded",
                            "Cache-Control": "no-cache",
                        }
                    ),
                    data={
                        "client_id": client_id,
                        "service_ticket": ticket,
                        "grant_type": di_grant_type,
                        "service_url": svc_url,
                    },
                    timeout=30,
                )
            except Exception as post_err:
                last_err = post_err
                continue

            if r.status_code == 429:
                raise gc_client.GarminConnectTooManyRequestsError("DI token exchange rate limited (429)")
            if not r.ok:
                last_err = f"HTTP {r.status_code}: {r.text[:200]}"
                continue

            try:
                data = r.json()
                di_token = data["access_token"]
                di_refresh = data.get("refresh_token")
                di_client_id = self._extract_client_id_from_jwt(di_token) or client_id
                break
            except Exception as e:
                last_err = e
                continue

        if not di_token:
            raise gc_client.GarminConnectAuthenticationError(
                f"DI token exchange failed for all client IDs ({last_err})"
            )

        self.di_token = di_token
        self.di_refresh_token = di_refresh
        self.di_client_id = di_client_id

    def patched_refresh_di_token(self) -> None:
        if not self.di_refresh_token or not self.di_client_id:
            raise gc_client.GarminConnectAuthenticationError("No DI refresh token available")
        di_token_url = getattr(
            self, "_di_token_url", f"https://diauth.{self.domain}/di-oauth2-service/oauth/token"
        )
        r = self._http_post(
            di_token_url,
            headers=gc_client._native_headers(
                {
                    "Authorization": gc_client._build_basic_auth(self.di_client_id),
                    "Accept": "application/json",
                    "Content-Type": "application/x-www-form-urlencoded",
                    "Cache-Control": "no-cache",
                }
            ),
            data={
                "grant_type": "refresh_token",
                "client_id": self.di_client_id,
                "refresh_token": self.di_refresh_token,
            },
            timeout=30,
        )
        if r.status_code == 429:
            raise gc_client.GarminConnectTooManyRequestsError("DI token refresh rate limited (429)")
        if not r.ok:
            raise gc_client.GarminConnectAuthenticationError(
                f"DI token refresh failed: {r.status_code} {r.text[:200]}"
            )
        data = r.json()
        self.di_token = data["access_token"]
        self.di_refresh_token = data.get("refresh_token", self.di_refresh_token)
        self.di_client_id = self._extract_client_id_from_jwt(self.di_token) or self.di_client_id

    def patched_mobile_login(self, sess: Any, email: str, password: str) -> None:
        ios_svc_url = getattr(
            self, "_ios_service_url", f"https://mobile.integration.{self.domain}/gcm/ios"
        )
        login_url = f"{self._sso}/mobile/api/login"
        login_params = {
            "clientId": gc_client.IOS_SSO_CLIENT_ID,
            "locale": "zh-CN" if "cn" in self.domain else "en-US",
            "service": ios_svc_url,
        }
        login_headers = {
            "User-Agent": gc_client.IOS_LOGIN_UA,
            "Accept": "application/json, text/plain, */*",
            "Content-Type": "application/json",
            "Origin": self._sso,
        }
        r = sess.post(
            login_url,
            params=login_params,
            headers=login_headers,
            json={
                "username": email,
                "password": password,
                "rememberMe": True,
                "captchaToken": "",
            },
            timeout=30,
        )
        if r.status_code == 429:
            raise gc_client.GarminConnectTooManyRequestsError(
                "Mobile login returned 429 — IP rate limited by Garmin"
            )
        try:
            res = r.json()
        except Exception as err:
            raise gc_client.GarminConnectConnectionError(
                f"Mobile login failed (non-JSON): HTTP {r.status_code}"
            ) from err

        resp_type = res.get("responseStatus", {}).get("type")
        if resp_type == "MFA_REQUIRED":
            self._mfa_method = res.get("customerMfaInfo", {}).get("mfaLastMethodUsed", "email")
            self._mfa_session = sess
            self._mfa_login_params = login_params
            self._mfa_post_headers = login_headers
            self._mfa_service_url = ios_svc_url
            self._mfa_flow = "ios"
            raise gc_client._MFARequired()

        if resp_type == "SUCCESSFUL":
            ticket = res["serviceTicketId"]
            self._establish_session(ticket, sess=sess, service_url=ios_svc_url)
            return

        if resp_type == "INVALID_USERNAME_PASSWORD":
            raise gc_client.GarminConnectAuthenticationError(
                "401 Unauthorized (Invalid Username or Password)"
            )
        if resp_type == "ACCOUNT_LOCKED":
            raise gc_client.GarminConnectAuthenticationError("ACCOUNT_LOCKED")
        if resp_type in (
            "PHONE_REGISTRATION_REQUIRED",
            "PHONE_VERIFICATION_REQUIRED",
            "CN_VERIFICATION_PHONE_NUMBER_NEEDED",
        ):
            raise gc_client.GarminConnectAuthenticationError("PHONE_REGISTRATION_REQUIRED")
        if resp_type in ("PASSWORD_CHANGE_REQUIRED", "RESET_PASSWORD"):
            raise gc_client.GarminConnectAuthenticationError("PASSWORD_CHANGE_REQUIRED")

        if res.get("error", {}).get("status-code") == "429":
            raise gc_client.GarminConnectTooManyRequestsError("Mobile login: 429 in JSON body")

        res_lower = json.dumps(res, ensure_ascii=False).lower()
        if resp_type in ("TOO_MANY_ATTEMPTS", "RATE_LIMITED", "TOO_MANY_REQUESTS") or any(
            k in res_lower
            for k in ("too many", "rate limit", "短时间", "多次登录", "过于频繁", "try again later")
        ):
            raise gc_client.GarminConnectTooManyRequestsError(f"Mobile login rate limited: {res}")

        raise gc_client.GarminConnectConnectionError(f"Mobile login failed: {res}")

    orig_widget_login = gc_client.Client._widget_web_login
    orig_portal_login = gc_client.Client._do_portal_web_login

    def patched_widget_login(self, email: str, password: str) -> None:
        try:
            return orig_widget_login(self, email, password)
        except gc_client.GarminConnectConnectionError as err:
            msg_lower = str(err).lower()
            if "update phone number" in msg_lower or "verify phone" in msg_lower:
                raise gc_client.GarminConnectAuthenticationError("PHONE_REGISTRATION_REQUIRED") from err
            if "change password" in msg_lower or "reset password" in msg_lower:
                raise gc_client.GarminConnectAuthenticationError("PASSWORD_CHANGE_REQUIRED") from err
            raise

    def patched_portal_login(self, sess: Any, email: str, password: str) -> None:
        try:
            return orig_portal_login(self, sess, email, password)
        except gc_client.GarminConnectConnectionError as err:
            msg = str(err)
            if any(
                k in msg
                for k in (
                    "PHONE_REGISTRATION_REQUIRED",
                    "PHONE_VERIFICATION_REQUIRED",
                    "CN_VERIFICATION_PHONE_NUMBER_NEEDED",
                )
            ):
                raise gc_client.GarminConnectAuthenticationError("PHONE_REGISTRATION_REQUIRED") from err
            if "ACCOUNT_LOCKED" in msg:
                raise gc_client.GarminConnectAuthenticationError("ACCOUNT_LOCKED") from err
            if "PASSWORD_CHANGE_REQUIRED" in msg:
                raise gc_client.GarminConnectAuthenticationError("PASSWORD_CHANGE_REQUIRED") from err
            raise

    def patched_establish(
        self, ticket: str, sess: Any = None, service_url: str | None = None
    ) -> None:
        try:
            self._exchange_service_ticket(ticket, service_url=service_url)
            return
        except Exception as e:
            logger.warning("DI token exchange failed (%s), trying JWT_WEB fallback", e)

        if sess is not None:
            self.cs = sess

        svc = service_url or getattr(self, "_portal_service_url", f"https://connect.{self.domain}/app")
        if "mobile.integration" in (svc or ""):
            svc = getattr(self, "_portal_service_url", f"https://connect.{self.domain}/app")

        try:
            self.cs.get(svc, params={"ticket": ticket}, allow_redirects=True, timeout=30)
        except Exception as ge:
            logger.warning("JWT_WEB consumption GET failed: %s", ge)

        jwt_web = None
        for c in self.cs.cookies.jar:
            if c.name == "JWT_WEB":
                jwt_web = c.value
                break

        if not jwt_web:
            raise gc_client.GarminConnectAuthenticationError(
                "JWT_WEB cookie not set after ticket consumption"
            )
        self.jwt_web = jwt_web

    def patched_complete_mfa(self, mfa_code: str) -> None:
        flow = getattr(self, "_mfa_flow", "portal")
        if flow == "widget":
            self._complete_mfa_widget(mfa_code)
            return

        sess = self._mfa_session
        mfa_json: Dict[str, Any] = {
            "mfaMethod": getattr(self, "_mfa_method", "email"),
            "mfaVerificationCode": mfa_code,
            "rememberMyBrowser": True,
            "reconsentList": [],
            "mfaSetup": False,
        }
        ios_svc_url = getattr(self, "_mfa_service_url", None) or getattr(
            self, "_ios_service_url", f"https://mobile.integration.{self.domain}/gcm/ios"
        )
        portal_svc_url = getattr(self, "_portal_service_url", f"https://connect.{self.domain}/app")
        locale = "zh-CN" if "cn" in (self.domain or "") else "en-US"
        flow_path = "mobile" if flow == "ios" else flow
        mfa_endpoints: List[Tuple[str, Dict[str, str], Dict[str, str]]] = [
            (
                f"{self._sso}/{flow_path}/api/mfa/verifyCode",
                self._mfa_login_params,
                self._mfa_post_headers,
            ),
        ]
        if flow_path == "mobile":
            mfa_endpoints.append(
                (
                    f"{self._sso}/portal/api/mfa/verifyCode",
                    {"clientId": gc_client.PORTAL_SSO_CLIENT_ID, "locale": locale, "service": portal_svc_url},
                    self._mfa_post_headers,
                )
            )
        else:
            mfa_endpoints.append(
                (
                    f"{self._sso}/mobile/api/mfa/verifyCode",
                    {"clientId": gc_client.IOS_SSO_CLIENT_ID, "locale": locale, "service": ios_svc_url},
                    self._mfa_post_headers,
                )
            )

        failures: List[str] = []
        rate_limited_count = 0
        for mfa_url, params, headers in mfa_endpoints:
            try:
                r = sess.post(mfa_url, params=params, headers=headers, json=mfa_json, timeout=30)
            except Exception as e:
                failures.append(f"{mfa_url}: connection error {e}")
                continue
            if r.status_code == 429:
                failures.append(f"{mfa_url}: HTTP 429")
                rate_limited_count += 1
                continue
            try:
                res = r.json()
            except Exception:
                failures.append(f"{mfa_url}: HTTP {r.status_code} non-JSON")
                continue
            if res.get("error", {}).get("status-code") == "429":
                failures.append(f"{mfa_url}: 429 in JSON body")
                rate_limited_count += 1
                continue
            if res.get("responseStatus", {}).get("type") == "SUCCESSFUL":
                ticket = res["serviceTicketId"]
                svc_url = getattr(self, "_mfa_service_url", None) or (
                    ios_svc_url if flow == "ios" else portal_svc_url
                )
                self._establish_session(ticket, sess=sess, service_url=svc_url)
                return
            failures.append(f"{mfa_url}: {res}")

        if rate_limited_count == len(mfa_endpoints):
            raise gc_client.GarminConnectTooManyRequestsError(
                f"MFA verification rate limited on all endpoints: {failures}"
            )
        raise gc_client.GarminConnectAuthenticationError(f"MFA verification failed: {failures}")

    def patched_client_login(
        self,
        email: str,
        password: str,
        prompt_mfa: Any = None,
        return_on_mfa: bool = False,
    ) -> tuple[str | None, Any]:
        if getattr(gc_client, "HAS_CFFI", False):
            strategies: list[tuple[str, Any]] = [
                ("mobile+cffi", lambda: self._mobile_login_cffi(email, password)),
                ("widget+cffi", lambda: self._widget_web_login(email, password)),
                ("portal+cffi", lambda: self._portal_web_login_cffi(email, password)),
            ]
        else:
            strategies = [
                ("mobile+requests", lambda: self._mobile_login_requests(email, password)),
                ("portal+requests", lambda: self._portal_web_login_requests(email, password)),
            ]

        last_err: Exception | None = None
        rate_limited_count = 0
        for name, run in strategies:
            try:
                logger.info("Trying Garmin strategy %s on %s", name, self.domain)
                run()
                return None, None
            except gc_client.GarminConnectAuthenticationError:
                raise
            except gc_client._MFARequired:
                if return_on_mfa:
                    return "needs_mfa", None
                if prompt_mfa:
                    self._complete_mfa(prompt_mfa())
                    return None, None
                raise gc_client.GarminConnectAuthenticationError(
                    "MFA Required but no prompt_mfa mechanism supplied"
                )
            except gc_client.GarminConnectTooManyRequestsError as e:
                logger.warning("%s returned 429: %s", name, e)
                rate_limited_count += 1
                last_err = e
                if rate_limited_count >= 2:
                    logger.warning("Stopping login strategy cascade after 2x HTTP 429")
                    break
                continue
            except Exception as e:
                logger.warning("%s failed: %s", name, e)
                last_err = e
                continue

        if rate_limited_count > 0 and (
            rate_limited_count >= 2
            or rate_limited_count == len(strategies)
            or "429" in str(last_err or "").lower()
            or "too many" in str(last_err or "").lower()
        ):
            raise gc_client.GarminConnectTooManyRequestsError(
                "All login strategies rate limited (429). Try again later."
            )
        raise gc_client.GarminConnectConnectionError(f"All login strategies exhausted: {last_err}")

    gc_client.Client._exchange_service_ticket = patched_exchange
    gc_client.Client._refresh_di_token = patched_refresh_di_token
    gc_client.Client._establish_session = patched_establish
    gc_client.Client._do_mobile_login = patched_mobile_login
    gc_client.Client._widget_web_login = patched_widget_login
    gc_client.Client._do_portal_web_login = patched_portal_login
    gc_client.Client._complete_mfa = patched_complete_mfa
    gc_client.Client.login = patched_client_login
    gc_client._rgm_relay_patched = True


_patch_garminconnect_relay()


def _require_secret(x_relay_secret: Optional[str]) -> None:
    expected = (os.getenv("GARMIN_RELAY_SECRET") or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="Relay secret not configured")
    if not x_relay_secret or not hmac.compare_digest(expected, x_relay_secret.strip()):
        raise HTTPException(status_code=403, detail="Forbidden")


def _classify_error(exc: Exception) -> str:
    msg_low = str(exc or "").lower()
    if isinstance(exc, gc_client.GarminConnectTooManyRequestsError) or any(
        k in msg_low
        for k in ("429", "too many", "rate limit", "频繁", "短时间", "多次登录")
    ):
        return "rate_limit"
    if isinstance(exc, gc_client.GarminConnectAuthenticationError) or any(
        k in msg_low
        for k in (
            "401",
            "invalid username or password",
            "account_locked",
            "phone_registration_required",
            "password_change_required",
        )
    ):
        return "auth"
    return "connection"


def _prune_mfa_sessions_locked(now_ts: float) -> None:
    expired = [k for k, v in _MFA_SESSIONS.items() if float(v.get("expires_at") or 0.0) <= now_ts]
    for k in expired:
        _MFA_SESSIONS.pop(k, None)
    while len(_MFA_SESSIONS) >= _MFA_MAX_ENTRIES:
        oldest_key = next(iter(_MFA_SESSIONS))
        _MFA_SESSIONS.pop(oldest_key, None)


def _fetch_profile_names(client_obj: Garmin, fallback_email: str) -> Tuple[str, str]:
    display_name = fallback_email
    full_name = ""
    try:
        social = client_obj.client.connectapi("/userprofile-service/socialProfile")
        if isinstance(social, dict):
            display_name = social.get("displayName") or fallback_email
            full_name = social.get("fullName") or ""
    except Exception as e:
        logger.debug("Best-effort socialProfile fetch skipped: %s", e)
    return display_name, full_name


class LoginRequest(BaseModel):
    email: str
    password: str
    domain: str = "garmin.com"


class MfaRequest(BaseModel):
    mfa_session_id: str
    mfa_code: str


class RefreshRequest(BaseModel):
    tokens_json: str
    domain: str = "garmin.com"


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "service": "garmin-global-auth-relay"}


@app.post("/v1/garmin/login")
def relay_login(
    req: LoginRequest,
    x_relay_secret: Optional[str] = Header(default=None, alias="X-Relay-Secret"),
) -> Dict[str, Any]:
    _require_secret(x_relay_secret)
    domain = (req.domain or "garmin.com").lower().strip()
    if domain not in ("garmin.com", "garmin.cn"):
        raise HTTPException(status_code=400, detail="Unsupported domain")

    email = (req.email or "").strip()
    try:
        g = Garmin(email, req.password, is_cn=(domain == "garmin.cn"), return_on_mfa=True)
        mfa_status, _ = g.login(tokenstore=None)
        if mfa_status == "needs_mfa":
            session_id = secrets.token_urlsafe(24)
            now_ts = time.time()
            with _MFA_LOCK:
                _prune_mfa_sessions_locked(now_ts)
                _MFA_SESSIONS[session_id] = {
                    "client": g,
                    "domain": domain,
                    "email": email,
                    "expires_at": now_ts + _MFA_TTL_SEC,
                }
            return {"status": "needs_mfa", "mfa_session_id": session_id, "domain": domain}

        display_name, full_name = _fetch_profile_names(g, email)
        return {
            "status": "ok",
            "tokens_json": g.client.dumps(),
            "display_name": display_name,
            "full_name": full_name,
            "domain": domain,
        }
    except Exception as e:
        err_type = _classify_error(e)
        logger.warning("Relay login failed for domain=%s error_type=%s", domain, err_type)
        return {"status": "error", "error_type": err_type, "error": str(e)}


@app.post("/v1/garmin/mfa")
def relay_mfa(
    req: MfaRequest,
    x_relay_secret: Optional[str] = Header(default=None, alias="X-Relay-Secret"),
) -> Dict[str, Any]:
    _require_secret(x_relay_secret)
    now_ts = time.time()
    with _MFA_LOCK:
        _prune_mfa_sessions_locked(now_ts)
        entry = _MFA_SESSIONS.get(req.mfa_session_id)

    if not entry:
        return {"status": "error", "error_type": "mfa_expired", "error": "MFA session expired"}

    g: Garmin = entry["client"]
    domain: str = entry["domain"]
    email: str = entry["email"]
    try:
        g.resume_login({}, (req.mfa_code or "").strip())
        with _MFA_LOCK:
            _MFA_SESSIONS.pop(req.mfa_session_id, None)
        display_name, full_name = _fetch_profile_names(g, email)
        return {
            "status": "ok",
            "tokens_json": g.client.dumps(),
            "display_name": display_name,
            "full_name": full_name,
            "domain": domain,
        }
    except Exception as e:
        err_type = _classify_error(e)
        logger.warning("Relay MFA failed for domain=%s error_type=%s", domain, err_type)
        return {"status": "error", "error_type": err_type, "error": str(e)}


@app.post("/v1/garmin/refresh")
def relay_refresh(
    req: RefreshRequest,
    x_relay_secret: Optional[str] = Header(default=None, alias="X-Relay-Secret"),
) -> Dict[str, Any]:
    _require_secret(x_relay_secret)
    domain = (req.domain or "garmin.com").lower().strip()
    if domain not in ("garmin.com", "garmin.cn"):
        raise HTTPException(status_code=400, detail="Unsupported domain")

    try:
        c = gc_client.Client(domain=domain)
        c.loads(req.tokens_json)
        c._refresh_di_token()
        return {"status": "ok", "tokens_json": c.dumps(), "domain": domain}
    except Exception as e:
        err_type = _classify_error(e)
        logger.warning("Relay refresh failed for domain=%s error_type=%s", domain, err_type)
        return {"status": "error", "error_type": err_type, "error": str(e)}
