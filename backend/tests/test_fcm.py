import json
import unittest

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from backend.notifications.fcm import FirebasePushClient, FirebaseResponseError


class FirebasePushTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.credentials = {
            "project_id": "kartiseret-test",
            "client_email": "notifier@example.com",
            "private_key": key.private_bytes(
                serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            ).decode(),
        }
        cls.payload = {
            "aps": {"alert": {"title": "New movie alerts", "body": "Two movies"}},
            "url": "https://seret.site/abcd1234",
        }

    def test_sends_account_scoped_data_and_reuses_oauth_token(self):
        requests = []

        def respond(request):
            requests.append(request)
            if request.url.host == "oauth2.googleapis.com":
                self.assertIn("assertion=", request.content.decode())
                return httpx.Response(200, json={"access_token": "test-access", "expires_in": 3600})
            self.assertEqual(request.headers["Authorization"], "Bearer test-access")
            message = json.loads(request.content)["message"]
            self.assertEqual(message["data"]["accountId"], "account-one")
            self.assertEqual(message["data"]["url"], self.payload["url"])
            self.assertNotIn("notification", message)
            return httpx.Response(200, json={"name": "projects/test/messages/1"})

        with httpx.Client(transport=httpx.MockTransport(respond)) as http:
            push = FirebasePushClient(self.credentials, http)
            for _ in range(2):
                self.assertEqual(push.send("registration-token", self.payload, "account-one"),
                                 "projects/test/messages/1")
        self.assertEqual(len(requests), 3)

    def test_marks_only_unregistered_tokens_for_deactivation(self):
        self.assertTrue(FirebaseResponseError(404, "UNREGISTERED").invalid_token)
        self.assertFalse(FirebaseResponseError(403, "SENDER_ID_MISMATCH").invalid_token)
        self.assertTrue(FirebaseResponseError(429, "QUOTA_EXCEEDED").retryable)
