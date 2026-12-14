"""Firebase HTTP v1 transport for account-scoped Android data messages."""
import base64
import json
import os
import re
import time

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

OAUTH_URL = "https://oauth2.googleapis.com/token"


def _encode(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


class FirebaseResponseError(RuntimeError):
    def __init__(self, status, reason):
        self.retryable = status in (401, 403, 429) or status >= 500
        self.invalid_token = reason == "UNREGISTERED"
        super().__init__(f"Firebase returned HTTP {status} ({reason}).")


class FirebasePushClient:
    def __init__(self, credentials, client=None, now=time.time):
        self.project = credentials["project_id"]
        self.email = credentials["client_email"]
        if not re.fullmatch(r"[a-z0-9-]{1,63}", self.project):
            raise ValueError("Invalid Firebase project ID.")
        self.key = serialization.load_pem_private_key(credentials["private_key"].encode(), None)
        if not isinstance(self.key, rsa.RSAPrivateKey):
            raise ValueError("Firebase requires an RSA service account key.")
        self.client = client or httpx.Client(timeout=15)
        self.owns_client = client is None
        self.now = now
        self.access_token = None
        self.expires = 0

    @classmethod
    def from_environment(cls):
        raw = os.environ.get("FCM_SERVICE_ACCOUNT_JSON")
        if not raw:
            raise RuntimeError("FCM_SERVICE_ACCOUNT_JSON is required for Android push.")
        try:
            return cls(json.loads(raw))
        except (ValueError, TypeError, KeyError) as error:
            raise RuntimeError("Invalid FCM service account configuration.") from error

    def authorization(self):
        now = int(self.now())
        if self.access_token and now < self.expires:
            return self.access_token
        header = _encode(b'{"alg":"RS256","typ":"JWT"}')
        claims = _encode(json.dumps({
            "iss": self.email, "aud": OAUTH_URL, "iat": now, "exp": now + 3600,
            "scope": "https://www.googleapis.com/auth/firebase.messaging",
        }).encode())
        body = f"{header}.{claims}"
        signature = _encode(self.key.sign(body.encode(), padding.PKCS1v15(), hashes.SHA256()))
        response = self.client.post(OAUTH_URL, data={
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": f"{body}.{signature}",
        })
        if response.status_code != 200:
            raise FirebaseResponseError(503, "OAUTH")
        result = response.json()
        self.access_token = result["access_token"]
        self.expires = now + max(0, int(result["expires_in"]) - 60)
        return self.access_token

    def send(self, token, payload, account_id):
        alert = payload["aps"]["alert"]
        response = self.client.post(
            f"https://fcm.googleapis.com/v1/projects/{self.project}/messages:send",
            headers={"Authorization": f"Bearer {self.authorization()}"},
            json={"message": {
                "token": token,
                "android": {"priority": "HIGH", "ttl": "86400s"},
                "data": {
                    "title": str(alert["title"])[:120], "body": str(alert["body"])[:500],
                    "url": str(payload["url"])[:512], "accountId": str(account_id),
                },
            }},
        )
        if response.status_code != 200:
            try:
                details = response.json().get("error", {}).get("details", [])
            except ValueError:
                details = []
            allowed = {"UNREGISTERED", "SENDER_ID_MISMATCH", "INVALID_ARGUMENT", "QUOTA_EXCEEDED"}
            reason = next((item["errorCode"] for item in details
                           if isinstance(item, dict) and item.get("errorCode") in allowed), "SEND")
            if response.status_code == 401:
                self.access_token = None
            raise FirebaseResponseError(response.status_code, reason)
        return response.json()["name"]

    def close(self):
        if self.owns_client:
            self.client.close()
