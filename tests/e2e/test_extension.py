"""End-to-end test: loads dist/extension in Chromium against mocked Steam responses.

Run from the repo root after `npm run build:dev`:
    python tests/e2e/test_extension.py
Needs: pip install playwright && python -m playwright install chromium
No Steam account or network access to Steam is used.
"""
import asyncio, base64, json, re, time, tempfile, pathlib, sys
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
EXT = str(ROOT / "dist" / "extension")
SHOTS = ROOT / "tests" / "e2e" / "screenshots"
if not (ROOT / "dist" / "extension" / "core" / "index.js").exists():
    sys.exit("dist/extension is missing. Run `npm run build:dev` first.")

async def until(pg, fn, timeout=40):
    t = time.time()
    while time.time() - t < timeout:
        if await fn(): return
        await asyncio.sleep(0.2)
    raise TimeoutError("condition not met")
def b64(o): return base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")
ME = "76561198000000001"
JWT = b64({"typ":"JWT","alg":"EdDSA"}) + "." + b64({"sub": ME, "exp": 9999999999}) + ".sig"
MEMBERS = {ME: "T", "76561198000000002": "Sis", "76561198000000003": "Dad"}
APPS = [
 {"appid": 413150, "name": "Stardew Valley", "owner_steamids": [ME, "76561198000000002", "76561198000000003"]},
 {"appid": 1145360, "name": "Hades", "owner_steamids": [ME, "76561198000000002"]},
 {"appid": 892970, "name": "Valheim", "owner_steamids": ["76561198000000003", ME]},
 {"appid": 220200, "name": "Kerbal Space Program", "owner_steamids": [ME]},
 {"appid": 367520, "name": "Hollow Knight", "owner_steamids": ["76561198000000002"]},
 {"appid": 105600, "name": "Terraria", "owner_steamids": ["76561198000000003"]},
 {"appid": 1086940, "name": "Baldur's Gate 3", "owner_steamids": [ME, "76561198000000003"]},
]
REQS = {413150: "<strong>Storage:</strong> 500 MB available space", 1145360: "<strong>Storage:</strong> 15 GB available space",
        892970: "<ul><li><strong>Storage:</strong> 1 GB available space</li></ul>", 220200: "<strong>Hard Drive:</strong> 4 GB HD space",
        367520: "<strong>Storage:</strong> 9 GB available space", 105600: None, 1086940: "<strong>Storage:</strong> 150 GB available space"}
calls = {"appdetails": 0}
async def route(r):
    u = r.request.url
    if "GetFamilyGroupForUser" in u:
        return await r.fulfill(json={"response": {"family_groupid": "123", "family_group": {"name": "The Family", "members": [{"steamid": k} for k in MEMBERS]}}})
    if "GetSharedLibraryApps" in u:
        return await r.fulfill(json={"response": {"apps": APPS}})
    if "/api/appdetails" in u:
        calls["appdetails"] += 1
        aid = int(u.split("appids=")[1].split("&")[0]); req = REQS[aid]
        data = {"pc_requirements": {"minimum": req} if req else []}
        return await r.fulfill(json={str(aid): {"success": True, "data": data}})
    if "steamcommunity.com/profiles/" in u:
        sid = u.split("/profiles/")[1].split("/")[0]
        return await r.fulfill(body=f"<profile><steamID><![CDATA[{MEMBERS[sid]}]]></steamID></profile>", content_type="text/xml")
    return await r.fulfill(status=404, body="")
async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), headless=True, channel="chromium",
            args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"], viewport={"width":1200,"height":900})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith("chrome-extension://") else route(r))
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker")
        ext = sw.url.split("/")[2]
        await ctx.add_cookies([{"name":"steamLoginSecure","value":f"{ME}%7C%7C{JWT}","domain":"store.steampowered.com","path":"/","secure":True,"httpOnly":True,"sameSite":"None"}])
        SHOTS.mkdir(parents=True, exist_ok=True)
        errors=[]
        pg = await ctx.new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(f"chrome-extension://{ext}/library.html")
        await pg.wait_for_selector("#view-library:not([hidden])")
        assert await pg.text_content("#count") == "4 of 7 games", "defaults to at least 2 copies"
        await pg.check("#chips input[data-mode=gte][data-n='0']")
        assert await pg.text_content("#count") == "7 of 7 games"
        assert await pg.is_disabled("#size-max") and await pg.input_value("#size-max") == "5"
        # owner filter: nothing checked shows everyone, a checked member narrows to their games
        await pg.screenshot(path=str(SHOTS / "owner_filter.png"))
        await pg.check(f"#owner-list input[value='{ME}']")
        assert await pg.text_content("#count") == "5 of 7 games"
        await pg.check("#owner-list input[value='76561198000000003']")
        assert await pg.text_content("#count") == "6 of 7 games", "any checked member"
        await pg.click("#owners-all")
        assert await pg.text_content("#count") == "7 of 7 games" and await pg.is_hidden("#owners-all")
        assert not await pg.is_checked(f"#owner-list input[value='{ME}']")
        # unchecking a copy shortcut shows every game
        await pg.check("#chips input[data-mode=eq][data-n='2']")
        assert await pg.text_content("#count") == "3 of 7 games"
        await pg.uncheck("#chips input[data-mode=eq][data-n='2']")
        assert await pg.text_content("#count") == "7 of 7 games"
        await pg.click("#pick-block summary")
        # picker no limit
        await pg.click("#pick"); await pg.wait_for_selector("#pick-result:not([hidden]) h3")
        assert calls["appdetails"] == 0, "no size lookups without a limit"
        # picker with 5GB limit
        await pg.check("#size-on")
        seen=set()
        for _ in range(15):
            await pg.click("#pick")
            await asyncio.sleep(0.3)
            await until(pg, lambda: pg.is_enabled("#pick"))
            h = await pg.query_selector("#pick-result h3")
            seen.add(await h.text_content() if h else await pg.text_content("#pick-result"))
        assert seen <= {"Stardew Valley", "Valheim", "Kerbal Space Program"} and len(seen) >= 2, seen
        # load all sizes
        await pg.click("#sizes-block summary")
        await pg.click("#load-sizes")
        async def done():
            return bool(re.search("Loaded|All shown", await pg.text_content("#size-progress") or ""))
        await until(pg, done)

        await pg.select_option("#sort", "size:1")
        sizes = [ (await (await r.query_selector(".r-name")).text_content()) + " " + (await (await r.query_selector(".r-size")).text_content()) for r in await pg.query_selector_all("#rows .result")]
        assert sizes[0] == "Stardew Valley 500 MB" and sizes[-1] == "Terraria ?", sizes
        await pg.screenshot(path=str(SHOTS / "library.png"), full_page=True)
        # cache persists
        n=calls["appdetails"]; await pg.reload(); await pg.wait_for_selector("#view-library:not([hidden])")
        assert await pg.text_content("#rows .result .r-size") == "500 MB" and calls["appdetails"] == n, "size cache persisted"
        # in-page button on a Steam page opens the library
        sp = await ctx.new_page()
        await ctx.route("https://store.steampowered.com/app/**", lambda r: r.fulfill(body="<html><body>Store</body></html>", content_type="text/html"))
        await sp.goto("https://store.steampowered.com/app/1")
        await sp.wait_for_selector("#ffc-open-btn")
        before = len(ctx.pages)
        await sp.click("#ffc-open-btn"); await asyncio.sleep(1)
        assert len(ctx.pages) > before and ctx.pages[-1].url.endswith("/library.html")
        assert not errors, errors
        print("All e2e checks passed.")
        await ctx.close()
asyncio.run(main())
