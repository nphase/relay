"""Browser authorization + PKCE, with a loopback callback and test mailbox."""
import base64
import hashlib
import secrets
import subprocess
from urllib.parse import urlencode, urlparse, parse_qs
from playwright.sync_api import sync_playwright

origin = "http://127.0.0.1:3917"
resource = origin + "/mcp"
redirect = origin + "/callback"
verifier = secrets.token_urlsafe(48)
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
params = dict(response_type="code", client_id="client", state=secrets.token_hex(16),
              code_challenge_method="S256", code_challenge=challenge, scope="board:read",
              resource=resource, redirect_uri=redirect)
url = origin + "/oauth/authorize?" + urlencode(params)
server = subprocess.Popen(["node", "cloud/fixture.mjs"], stdout=subprocess.PIPE, text=True)
try:
    assert server.stdout.readline().strip()=="ready"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
        page = browser.new_page()
        page.set_default_timeout(5000)
        page.goto(url)
        page.fill('[name=email]', 'consent'+secrets.token_hex(6)+'@example.org')
        page.get_by_text("Send code").click()
        page.wait_for_selector("[name=code]")
        page.fill("[name=code]",server.stdout.readline().strip())
        page.get_by_role("button", name="Sign in").click()
        page.locator("#deny").click()
        page.wait_for_url(redirect+"?*")
        assert "error=access_denied" in page.url
        page.goto(url)
        assert page.locator("#allow").is_disabled()
        page.select_option("#grantProject",index=1)
        page.click("#allow")
        page.wait_for_url(redirect+"?*")
        result = parse_qs(urlparse(page.url).query)
        assert result["state"]==[params["state"]]
        response = page.request.post(origin+"/oauth/token",form=dict(grant_type="authorization_code",
            client_id="client",resource=resource,redirect_uri=redirect,code=result["code"][0],code_verifier=verifier))
        assert response.status==200
        page.goto(origin)
        page.get_by_role("button",name="MCP",exact=True).click()
        page.get_by_text("Revoke client").click()
        page.get_by_text("Revoke client").wait_for(state="hidden")
        assert page.request.post(resource,headers={"Authorization":"Bearer "+response.json()["access_token"]},data={}).status==401
        print("Verified consent, denial, token exchange and UI revocation")
finally:
    server.terminate()
    server.wait()
