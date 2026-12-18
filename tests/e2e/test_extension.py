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
 # Free to play: Steam returns it flagged even when excluded games aren't asked for. Hidden by default.
 {"appid": 440, "name": "Team Fortress 2", "owner_steamids": [ME, "76561198000000003"], "exclude_reason": 3},
]
NOW = int(time.time())
APPS[1].update(rt_time_acquired=NOW - 2 * 86400, rt_last_played=NOW - 3600, rt_playtime=120)  # Hades: new, played
APPS[0].update(rt_time_acquired=NOW - 400 * 86400, rt_last_played=NOW - 86400, rt_playtime=600)  # Stardew: played
REQS = {413150: "<strong>Storage:</strong> 500 MB available space", 1145360: "<strong>Storage:</strong> 15 GB available space",
        892970: "<ul><li><strong>Storage:</strong> 1 GB available space</li></ul>", 220200: "<strong>Hard Drive:</strong> 4 GB HD space",
        367520: "<strong>Storage:</strong> 9 GB available space", 105600: None, 1086940: "<strong>Storage:</strong> 150 GB available space"}
# Store categories: 1 Multi-player, 2 Single-player, 9 Co-op, 24 Shared/Split Screen, 36 Online PvP,
# 38 Online Co-op, 39 Shared/Split Screen Co-op, 44 Remote Play Together, 48 LAN Co-op
CATS = {413150: [2, 1, 9, 38, 39, 24], 1145360: [2], 892970: [2, 1, 9, 38], 220200: [2], 367520: [2],
        105600: [2, 1, 36], 1086940: [2, 1, 9, 38, 48, 44]}
calls = {"appdetails": 0}
async def route(r):
    u = r.request.url
    if "GetFamilyGroupForUser" in u:
        return await r.fulfill(json={"response": {"family_groupid": "123", "family_group": {"name": "The Family", "members": [{"steamid": k} for k in MEMBERS]}}})
    if "GetSharedLibraryApps" in u:
        calls["library"] = calls.get("library", 0) + 1
        return await r.fulfill(json={"response": {"apps": APPS}})
    if "/api/appdetails" in u:
        calls["appdetails"] += 1
        aid = int(u.split("appids=")[1].split("&")[0])
        calls.setdefault("appids", []).append(aid)
        req = REQS.get(aid)
        data = {"pc_requirements": {"minimum": req} if req else [],
                "categories": [{"id": c, "description": ""} for c in CATS.get(aid, [])]}
        return await r.fulfill(json={str(aid): {"success": True, "data": data}})
    if "steamcommunity.com/profiles/" in u:
        sid = u.split("/profiles/")[1].split("/")[0]
        return await r.fulfill(body=f"<profile><steamID><![CDATA[{MEMBERS[sid]}]]></steamID></profile>", content_type="text/xml")
    return await r.fulfill(status=404, body="")
# A store page with Steam's family banner (markup and CSS rules from the live store) for any
# app other than 1, which has no banner.
BANNER_CSS = """
body { background: #1b2838; color: #c6d4df; font: 12px Arial, sans-serif; margin: 20px; }
#game_area_purchase { width: 616px; }
.game_purchase_area_owned_by_family { height: 40px; padding-inline-start: 46px; position: relative; border-radius: 4px;
  background-color: rgba( 0, 0, 0, 0.2 ); font-size: 12px; color: #acb2b8; z-index: 0; }
.game_purchase_area_owned_by_family .family_icon { position: absolute; inset-inline-start: 12px; top: 11px; }
.game_purchase_area_owned_by_family .family_icon img { height: 16px; filter: brightness(0.75); }
.game_purchase_area_owned_by_family .family_info { padding-top: 12px; }
p { margin: 0; }
.game_area_purchase_game { position: relative; margin-top: 20px; padding: 16px; height: 60px; background: #2a475e; }
.package_in_library_flag { font-size: 10px; box-shadow: 1px 1px 2px #000000; display: inline-block; position: absolute;
  top: -8px; inset-inline-start: -6px; height: 18px; line-height: 19px; padding-block: 0; padding-inline: 4px 6px;
  white-space: nowrap; z-index: 5; text-transform: uppercase; }
.package_in_library_flag.in_family_library { background: linear-gradient(to right, #47bfff 5%, #1a44c2 60%); color: #eeeeee; }
.package_in_library_flag > img.icon { height: 10px; }
"""
FLAG = '<div class="package_in_library_flag in_family_library"><img class="icon" src="https://store.akamai.steamstatic.com/public/images/v6/ico/ico_familysharing.png"> <span>In Steam Family Library</span></div>'
# One box for a single game (left alone: the banner covers it) and one collection of two games and a DLC.
# Steam cuts names off in the collapsed item list; the capsule images keep the full name.
BOXES = f"""<div class="game_area_purchase_game_wrapper"><div class="game_area_purchase_game" id="single">{FLAG}<h2>Buy the game</h2></div></div>
<div class="game_area_purchase_game_wrapper"><div class="game_area_purchase_game" id="collection">{FLAG}<h2>Buy the collection</h2>
<p class="package_contents"><b>Includes 3 items:</b> <a href="https://store.steampowered.com/app/1086940/Baldurs_Gate_3/">Baldur's Gate 3</a>,
<a href="https://store.steampowered.com/app/367520/Hollow_Knight/">Hollow Knight</a>, <a href="https://store.steampowered.com/app/999998/Season_Pass/">Hollow Knigh</a></p>
<div class="package_contents_capsule" data-ds-appid="1086940"><img alt="Baldur's Gate 3"></div>
<div class="package_contents_capsule" data-ds-appid="367520"><img alt="Hollow Knight"></div>
<div class="package_contents_capsule" data-ds-appid="999998"><img alt="Hollow Knight Season Pass"></div></div></div>"""
async def store_page(r):
    if re.search(r"/app/1/?$", r.request.url):
        return await r.fulfill(body="<html><body>Store</body></html>", content_type="text/html")
    banner = """<div class="game_purchase_area_owned_by_family"><div class="family_icon"><img src="https://store.akamai.steamstatic.com/public/images/v6/ico/ico_familysharing.png"></div>
<div class="family_info"><p>A member of your Steam Family already owns this game</p></div></div>"""
    await r.fulfill(content_type="text/html", body=f"<html><head><style>{BANNER_CSS}</style></head><body><div id=\"game_area_purchase\">{banner}{BOXES}</div></body></html>")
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
        # new games in the background: the first check only saves a mark, then counts on the toolbar icon
        HADES_MS = APPS[1]["rt_time_acquired"] * 1000
        badge = lambda: sw.evaluate("chrome.action.getBadgeText({})")
        mark = lambda: sw.evaluate("chrome.storage.local.get('lastVisit').then((r) => r.lastVisit?.['123'] ?? null)")
        fire = "chrome.alarms.create('check-new-games', { when: Date.now() + 100 })"
        await sw.evaluate("chrome.storage.local.set({ backgroundNew: true })")
        await sw.evaluate(fire)
        await until(sw, lambda: mark())
        assert await mark() == HADES_MS, "first check: the newest game's date, nothing counted"
        assert await badge() == ""
        await sw.evaluate(f"chrome.storage.local.set({{ lastVisit: {{ '123': {HADES_MS - 86400000} }} }})")
        await sw.evaluate(fire)
        await until(sw, lambda: badge())
        assert await badge() == "1"
        pg = await ctx.new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(f"chrome-extension://{ext}/library.html")
        await pg.wait_for_selector("#view-library:not([hidden])")
        assert await badge() == "", "opening the library page clears the count"
        # since your last visit: a line with the new games, kept until dismissed
        assert await pg.text_content("#whats-new-text") == "1 game joined your family library since your last visit."
        await pg.reload(); await pg.wait_for_selector("#view-library:not([hidden])")
        assert await pg.is_visible("#whats-new"), "a reload keeps it"
        await pg.click("#whats-new-show")
        assert await pg.text_content("#count") == "1 of 7 games"
        assert await pg.text_content("#whats-new-show") == "Show all games"
        await pg.screenshot(path=str(SHOTS / "whats_new.png"))
        await pg.click("#whats-new-show")
        assert await pg.text_content("#count") == "7 of 7 games"
        await pg.click("#whats-new-dismiss")
        assert await pg.is_hidden("#whats-new")
        async def marked(): return await mark() == HADES_MS
        await until(pg, marked)  # dismissing saves the newest game's date
        # the toolbar count leaves out games the page already showed
        await sw.evaluate(f"chrome.storage.local.set({{ lastVisit: {{ '123': {HADES_MS - 86400000} }} }})")
        await sw.evaluate(fire)
        await asyncio.sleep(1.5)
        assert await badge() == "", "shown on the page: no count"
        await sw.evaluate(f"chrome.storage.local.set({{ lastVisit: {{ '123': {HADES_MS} }} }})")
        await pg.reload(); await pg.wait_for_selector("#view-library:not([hidden])")
        assert await pg.is_hidden("#whats-new")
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
        # new fields: New tag, play history filter, sort by date added
        hades = pg.locator("#rows .result", has_text="Hades")
        assert await hades.locator(".r-tag.new").count() == 1, "recently added game is tagged New"
        assert await pg.locator("#rows .r-tag.new").count() == 1
        assert not await pg.is_visible("#play-list"), "More filters starts closed"
        await pg.click("summary:has-text('More filters')")
        await pg.check("#play-list input[data-played=played]")
        assert await pg.text_content("#count") == "2 of 7 games"
        await pg.check("#play-list input[data-played=never]")
        assert await pg.text_content("#count") == "5 of 7 games", "games with no play data count as never played"
        await pg.uncheck("#play-list input[data-played=never]")
        assert await pg.text_content("#count") == "7 of 7 games"
        await pg.select_option("#sort", "added:-1")
        assert (await pg.text_content("#rows .result .r-name")).startswith("Hades")
        await hades.hover()
        await pg.wait_for_selector(".store-tip:not([hidden])")
        assert await pg.text_content(".store-tip") == "You've played 2 h"
        await pg.mouse.move(5, 5)
        assert await pg.is_hidden(".store-tip")
        await pg.select_option("#sort", "copies:-1")
        # availability: "Can be borrowed" starts checked, so games that can't be borrowed are hidden
        OK, NO = "#avail-list input[data-avail=ok]", "#avail-list input[data-avail=no]"
        assert not await pg.is_visible("#avail-list"), "Narrow by availability starts closed"
        await pg.click("summary:has-text('Narrow by availability')")
        assert await pg.is_checked(OK) and not await pg.is_checked(NO)
        assert await pg.locator("#rows .result", has_text="Team Fortress 2").count() == 0
        await pg.check(NO)
        assert await pg.text_content("#count") == "8 of 8 games", "both checked shows every game"
        tf2 = pg.locator("#rows .result.excluded", has_text="Team Fortress 2")
        assert await tf2.count() == 1 and "Free to play" in await tf2.locator(".r-reason").text_content()
        await pg.screenshot(path=str(SHOTS / "excluded.png"))
        await pg.uncheck(OK)
        assert await pg.text_content("#count") == "1 of 1 games", "only the games that can't be borrowed"
        assert await pg.text_content("#chips input[data-n='0'] ~ .label .count") == "1"
        await pg.screenshot(path=str(SHOTS / "only_excluded.png"))
        await pg.uncheck(NO)
        assert await pg.text_content("#count") == "8 of 8 games", "nothing checked shows every game"
        await pg.check(OK)
        assert await pg.text_content("#count") == "7 of 7 games"
        # unchecking a copy shortcut shows every game
        await pg.check("#chips input[data-mode=eq][data-n='2']")
        assert await pg.text_content("#count") == "3 of 7 games"
        await pg.uncheck("#chips input[data-mode=eq][data-n='2']")
        assert await pg.text_content("#count") == "7 of 7 games"
        await pg.click("#pick-block summary")
        # picker no limit
        await pg.click("#pick"); await pg.wait_for_selector("#pick-result:not([hidden]) h3")
        assert calls["appdetails"] == 0, "no size lookups without a limit"
        # multiplayer: open by default; categories are looked up only for the games shown
        PL = "#players-list input[data-players='{}']"
        assert await pg.is_visible("#players-list"), "Narrow by number of players starts open"
        assert await pg.locator("#players-list .count").count() == 0, "no counts until categories are known"
        async def checked():
            return await pg.is_hidden("#players-spinner") and not await pg.text_content("#players-progress")
        await pg.check("#chips input[data-mode=gte][data-n='3']")
        await pg.check(PL.format("coop"))
        await until(pg, checked)
        assert calls.get("appids") == [413150], calls.get("appids")
        assert await pg.text_content("#count") == "1 of 7 games"
        await pg.check("#chips input[data-mode=gte][data-n='0']")
        await until(pg, lambda: pg.locator("#players-spinner:not([hidden])").count())
        assert "Checking" in await pg.text_content("#players-progress")
        await until(pg, checked)
        assert calls["appids"] == [413150, 1086940, 1145360, 892970, 367520, 220200, 105600], \
            ("most copies first, then by name", calls["appids"])
        assert await pg.text_content("#count") == "3 of 7 games", "co-op"
        assert 440 not in calls["appids"], "no lookup for a game that's hidden"
        counts = [await pg.text_content(f"{PL.format(v)} ~ .label .count") for v in ("multi", "coop", "onecopy")]
        assert counts == ["4", "3", "2"], counts
        await pg.hover("#players-list label:has(input[data-players='onecopy'])")
        await pg.wait_for_selector(".store-tip:not([hidden])")
        assert "Remote Play Together" in await pg.text_content(".store-tip")
        await pg.mouse.move(5, 5)
        await pg.check(PL.format("onecopy"))
        assert await pg.text_content("#count") == "3 of 7 games", "checked rows add up (both one copy games are co-op)"
        await pg.uncheck(PL.format("coop"))
        assert await pg.text_content("#count") == "2 of 7 games", "one copy is enough"
        await pg.check(PL.format("multi"))
        assert await pg.text_content("#count") == "4 of 7 games"
        await pg.screenshot(path=str(SHOTS / "multiplayer.png"))
        await pg.uncheck(PL.format("multi"))
        await pg.uncheck(PL.format("onecopy"))
        assert await pg.text_content("#count") == "7 of 7 games"
        n = calls["appdetails"]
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
        assert calls["appdetails"] == n, "picker reused sizes the category lookups found"
        # load all sizes
        await pg.click("#sizes-block summary")
        # rows are rebuilt on every change but keep their image elements, so images don't flicker
        await pg.evaluate("document.querySelectorAll('#rows img').forEach((img) => { img.dataset.keep = '1'; })")
        kept = await pg.locator("#rows img").count()
        await pg.select_option("#sort", "name:1")
        assert kept == 7 and await pg.locator("#rows img[data-keep]").count() == kept, "rows reuse their images"
        await pg.select_option("#sort", "copies:-1")
        await pg.click("#load-sizes")
        async def done():
            return bool(re.search("Loaded|All shown", await pg.text_content("#size-progress") or ""))
        await until(pg, done)
        assert 440 not in calls.get("appids", []), "no size lookup for an excluded game"

        await pg.select_option("#sort", "size:1")
        sizes = [ (await (await r.query_selector(".r-name")).text_content()) + " " + (await (await r.query_selector(".r-size")).text_content()) for r in await pg.query_selector_all("#rows .result")]
        assert sizes[0] == "Stardew Valley 500 MB" and sizes[-1] == "Terraria ?", sizes
        await pg.screenshot(path=str(SHOTS / "library.png"), full_page=True)
        # cache persists
        n=calls["appdetails"]; libs=calls["library"]; await pg.reload(); await pg.wait_for_selector("#view-library:not([hidden])")
        assert await pg.text_content("#rows .result .r-size") == "500 MB" and calls["appdetails"] == n, "size cache persisted"
        assert calls["library"] == libs, "reopened moments later, the page reuses the library it loaded"
        async def refreshed(): return calls["library"] == libs + 1
        await pg.click("#refresh"); await until(pg, refreshed)
        await pg.wait_for_selector("#view-library:not([hidden])")
        # in-page button on a Steam page opens the library
        sp = await ctx.new_page()
        await ctx.route("https://store.steampowered.com/app/**", store_page)
        await sp.goto("https://store.steampowered.com/app/1")
        await sp.wait_for_selector("#ffc-open-btn")
        before = len(ctx.pages)
        await sp.click("#ffc-open-btn"); await asyncio.sleep(1)
        assert len(ctx.pages) > before and ctx.pages[-1].url.endswith("/library.html")
        # Steam's family banner on a store page gets the copy count and owners, from the library the page loaded
        assert await sp.locator(".ffc-family").count() == 0, "no banner, nothing added"
        loads = calls["library"]
        await sp.goto("https://store.steampowered.com/app/367520/Hollow_Knight/")
        await sp.wait_for_selector(".family_info .ffc-family")
        assert await sp.text_content(".family_info p") == "A member of your Steam Family already owns this game · 1 copy (Sis)"
        await sp.hover(".family_info .ffc-family")
        assert await sp.text_content(".ffc-store-tip") == "Added by Family Library Tools (unofficial)"
        await sp.mouse.move(5, 300)
        # the family tag on a collection's purchase box gets the copy range, with each item on hover
        await sp.wait_for_selector("#collection .ffc-family")
        assert await sp.text_content("#collection .ffc-family") == " · 1–2 copies"
        assert await sp.locator("#single .ffc-family").count() == 0, "a single game's box is left alone"
        await sp.hover("#collection .package_in_library_flag")
        tip = await sp.text_content(".ffc-store-tip")
        assert tip.startswith("Baldur's Gate 3: 2 copies (T, Dad)\nHollow Knight: 1 copy (Sis)\nHollow Knight Season Pass: not counted\n"), tip
        assert "DLC isn't counted" in tip and tip.endswith("Added by Family Library Tools (unofficial)"), tip
        await sp.screenshot(path=str(SHOTS / "store_banner.png"), clip={"x": 0, "y": 0, "width": 700, "height": 330})
        await sp.goto("https://store.steampowered.com/app/1086940/")
        await sp.wait_for_selector(".family_info .ffc-family")
        assert "2 copies (T, Dad)" in await sp.text_content(".family_info p")
        await sp.goto("https://store.steampowered.com/app/440/")
        await sp.wait_for_selector(".family_info .ffc-family")
        assert "Free to play" in await sp.text_content(".family_info .ffc-family"), "says why it can't be borrowed"
        assert calls["library"] == loads, ("store pages reuse the library page's library", calls["library"] - loads)
        await sp.goto("https://store.steampowered.com/app/999999/")
        await asyncio.sleep(1)
        assert await sp.locator(".family_info .ffc-family").count() == 0, "not in the library (DLC, for example): nothing added"
        assert not errors, errors
        print("All e2e checks passed.")
        await ctx.close()
asyncio.run(main())
