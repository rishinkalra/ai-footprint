"""Enters the Mac App Store listing for AI Footprint from store/app-store-mac.md, through the App Store Connect API.
It never submits anything to App Review. Safe to run again: each step updates in place or is skipped if done.

    /opt/homebrew/opt/python@3.14/bin/python3.14 store/asc_mac.py [--build N] [--no-screens]

Sets: version number and copyright, description, keywords, promotional text, support and marketing URLs, name,
subtitle, privacy policy URL, categories, age rating answers, content rights, review contact and notes, a free
price in every territory, the screenshots in store/listing/, and (with --build) the build to submit.
App Privacy ("Data Not Collected") can only be set on the website.

It uses Rishin's App Store Connect client in ~/feedback (stores.apple_token), so no key is read or printed here.
"""
import argparse, hashlib, json, pathlib, re, sys, time, urllib.request

sys.path.insert(0, str(pathlib.Path.home() / "feedback"))
import release, stores  # noqa: E402

APP = "6852296011"
OTHER_APP = "6849493945"  # Broadside: the review contact is copied from it
HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
DOC = (HERE / "app-store-mac.md").read_text()
A = stores.ASC
asc = release.fresh_asc(stores)


def call(method, path, body=None, params=None, missing_ok=False):
    try:
        return asc(method, A + path, params or {}, body=body)
    except stores.StoreError as e:
        if missing_ok and e.status == 404:
            return {}
        raise


def patch(kind, id_, attrs=None, rels=None):
    data = {"type": kind, "id": id_}
    if attrs: data["attributes"] = attrs
    if rels: data["relationships"] = rels
    return call("PATCH", f"/v1/{kind}/{id_}", {"data": data})


# ---- text from app-store-mac.md -------------------------------------------------------------------------------
def code(label):
    """The `value` right after **label**."""
    return re.search(r"\*\*" + re.escape(label) + r"\*\*[^`\n]*`([^`]+)`", DOC).group(1)


def quote(after):
    """The > block quote that follows the line containing `after`, as plain text with paragraphs."""
    rest = DOC[DOC.index(after):].split("\n")[1:]
    while rest and not rest[0].startswith(">"):
        rest.pop(0)
    out = []
    for line in rest:
        if not line.startswith(">"):
            break
        out.append(line[2:] if line.startswith("> ") else "")
    return "\n".join(out).strip()


NAME = code("Name")
SUBTITLE = code("Subtitle")
KEYWORDS = re.search(r"\*\*Keywords\*\*.*?```\n(.+?)\n```", DOC, re.S).group(1).strip()
PROMO = quote("**Promotional text**")
DESCRIPTION = quote("**Description:**")
REVIEW_NOTES = quote("## App Review notes")
url = lambda field: re.search(r"\| " + field + r" \| (\S+) \|", DOC).group(1)
SUPPORT, MARKETING, PRIVACY = url("Support URL"), url("Marketing URL"), url("Privacy policy URL")
VERSION = json.loads((ROOT / "manifest.json").read_text())["version"]
COPYRIGHT = "2026 Rishin Kalra"

assert len(NAME) <= 30 and len(SUBTITLE) <= 30 and len(KEYWORDS) <= 100 and len(PROMO) <= 170, "too long"
assert len(DESCRIPTION) <= 4000 and len(REVIEW_NOTES) <= 4000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", type=int, help="build number (CURRENT_PROJECT_VERSION) to attach")
    ap.add_argument("--no-screens", action="store_true")
    o = ap.parse_args()

    v = next(x for x in call("GET", f"/v1/apps/{APP}/appStoreVersions")["data"]
             if x["attributes"]["appStoreState"] in release.EDITABLE and x["attributes"]["platform"] == "MAC_OS")
    patch("appStoreVersions", v["id"], {"versionString": VERSION, "copyright": COPYRIGHT, "releaseType": "AFTER_APPROVAL"})
    print("version", VERSION, "copyright, release after approval")

    loc = next(x for x in call("GET", f"/v1/appStoreVersions/{v['id']}/appStoreVersionLocalizations")["data"]
               if x["attributes"]["locale"] == "en-US")
    patch("appStoreVersionLocalizations", loc["id"], {"description": DESCRIPTION, "keywords": KEYWORDS,
          "promotionalText": PROMO, "supportUrl": SUPPORT, "marketingUrl": MARKETING})
    print("description, keywords, promotional text, support and marketing URLs")

    info = next(x for x in call("GET", f"/v1/apps/{APP}/appInfos")["data"]
                if x["attributes"]["state"] != "READY_FOR_DISTRIBUTION")
    il = next(x for x in call("GET", f"/v1/appInfos/{info['id']}/appInfoLocalizations")["data"]
              if x["attributes"]["locale"] == "en-US")
    patch("appInfoLocalizations", il["id"], {"name": NAME, "subtitle": SUBTITLE, "privacyPolicyUrl": PRIVACY})
    print("name, subtitle, privacy policy URL")

    cat = lambda c: {"data": {"type": "appCategories", "id": c}}
    patch("appInfos", info["id"], rels={"primaryCategory": cat("PRODUCTIVITY"), "secondaryCategory": cat("UTILITIES")})
    print("categories: Productivity, Utilities")

    age = call("GET", f"/v1/appInfos/{info['id']}/ageRatingDeclaration")["data"]
    patch("ageRatingDeclarations", age["id"], {
        "advertising": False, "alcoholTobaccoOrDrugUseOrReferences": "NONE", "contests": "NONE",
        "gambling": False, "gamblingSimulated": "NONE", "gunsOrOtherWeapons": "NONE", "healthOrWellnessTopics": False,
        "lootBox": False, "medicalOrTreatmentInformation": "NONE", "messagingAndChat": False, "parentalControls": False,
        "profanityOrCrudeHumor": "NONE", "ageAssurance": False, "sexualContentGraphicAndNudity": "NONE",
        "sexualContentOrNudity": "NONE", "horrorOrFearThemes": "NONE", "matureOrSuggestiveThemes": "NONE",
        "unrestrictedWebAccess": False, "userGeneratedContent": False, "violenceCartoonOrFantasy": "NONE",
        "violenceRealisticProlongedGraphicOrSadistic": "NONE", "violenceRealistic": "NONE",
        "datingAndRelationships": False, "sharedLocation": False, "socialMedia": False})
    print("age rating answers: none of the listed content")

    patch("apps", APP, {"contentRightsDeclaration": "DOES_NOT_USE_THIRD_PARTY_CONTENT"})
    print("content rights: no third-party content")

    bv = call("GET", f"/v1/apps/{OTHER_APP}/appStoreVersions", params={"limit": "1"})["data"][0]
    contact = call("GET", f"/v1/appStoreVersions/{bv['id']}/appStoreReviewDetail")["data"]["attributes"]
    attrs = {k: contact[k] for k in ("contactFirstName", "contactLastName", "contactPhone", "contactEmail")}
    attrs.update(demoAccountRequired=False, notes=REVIEW_NOTES)
    rd = call("GET", f"/v1/appStoreVersions/{v['id']}/appStoreReviewDetail", missing_ok=True).get("data")
    if rd:
        patch("appStoreReviewDetails", rd["id"], attrs)
    else:
        call("POST", "/v1/appStoreReviewDetails", {"data": {"type": "appStoreReviewDetails", "attributes": attrs,
             "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": v["id"]}}}}})
    print("review contact (copied from Broadside) and notes")

    set_price_free()
    set_availability()
    if not o.no_screens:
        upload_screens(loc["id"])

    if o.build:
        b = next(x for x in call("GET", "/v1/builds", params={"filter[app]": APP, "filter[version]": str(o.build)})["data"])
        call("PATCH", f"/v1/appStoreVersions/{v['id']}/relationships/build", {"data": {"type": "builds", "id": b["id"]}})
        print("build", o.build, "attached")


def set_price_free():
    if call("GET", f"/v1/appPriceSchedules/{APP}/manualPrices", params={"limit": "1"}, missing_ok=True).get("data"):
        print("price: already set"); return
    points = call("GET", f"/v1/apps/{APP}/appPricePoints", params={"filter[territory]": "USA", "limit": "200"})["data"]
    free = next(p["id"] for p in points if float(p["attributes"]["customerPrice"]) == 0)
    call("POST", "/v1/appPriceSchedules", {"data": {"type": "appPriceSchedules", "relationships": {
         "app": {"data": {"type": "apps", "id": APP}},
         "baseTerritory": {"data": {"type": "territories", "id": "USA"}},
         "manualPrices": {"data": [{"type": "appPrices", "id": "${p0}"}]}}},
         "included": [{"type": "appPrices", "id": "${p0}", "attributes": {"startDate": None},
                       "relationships": {"appPricePoint": {"data": {"type": "appPricePoints", "id": free}}}}]})
    print("price: free")


def set_availability():
    if call("GET", f"/v1/apps/{APP}/appAvailabilityV2", missing_ok=True).get("data"):
        print("availability: already set"); return
    terrs, params = [], {"limit": "200"}
    while True:
        r = call("GET", "/v1/territories", params=params)
        terrs += [t["id"] for t in r["data"]]
        nxt = r.get("links", {}).get("next")
        if not nxt:
            break
        params = dict(p.split("=", 1) for p in nxt.split("?", 1)[1].split("&"))
    call("POST", "/v2/appAvailabilities", {"data": {"type": "appAvailabilities",
         "attributes": {"availableInNewTerritories": True},
         "relationships": {"app": {"data": {"type": "apps", "id": APP}},
                           "territoryAvailabilities": {"data": [{"type": "territoryAvailabilities", "id": f"${{{t}}}"}
                                                                 for t in terrs]}}},
         "included": [{"type": "territoryAvailabilities", "id": f"${{{t}}}", "attributes": {"available": True},
                       "relationships": {"territory": {"data": {"type": "territories", "id": t}}}} for t in terrs]})
    print(f"availability: {len(terrs)} countries and regions, and new ones as they are added")


def upload_screens(loc_id):
    pngs = sorted((HERE / "listing").glob("screenshot-*.png"))
    sets = call("GET", f"/v1/appStoreVersionLocalizations/{loc_id}/appScreenshotSets")["data"]
    s = next((x for x in sets if x["attributes"]["screenshotDisplayType"] == "APP_DESKTOP"), None)
    if s:
        for c in call("GET", f"/v1/appScreenshotSets/{s['id']}/appScreenshots")["data"]:
            call("DELETE", f"/v1/appScreenshots/{c['id']}")
    else:
        s = call("POST", "/v1/appScreenshotSets", {"data": {"type": "appScreenshotSets",
                 "attributes": {"screenshotDisplayType": "APP_DESKTOP"}, "relationships": {
                 "appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations", "id": loc_id}}}}})["data"]
    for png in pngs:
        data = png.read_bytes()
        shot = call("POST", "/v1/appScreenshots", {"data": {"type": "appScreenshots",
                    "attributes": {"fileName": png.name, "fileSize": len(data)},
                    "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": s["id"]}}}}})["data"]
        for op in shot["attributes"]["uploadOperations"]:
            req = urllib.request.Request(op["url"], data=data[op["offset"]:op["offset"] + op["length"]], method=op["method"])
            for h in op.get("requestHeaders") or []:
                req.add_header(h["name"], h["value"])
            urllib.request.urlopen(req).read()
        patch("appScreenshots", shot["id"], {"uploaded": True, "sourceFileChecksum": hashlib.md5(data).hexdigest()})
        print("  screenshot", png.name)
    for _ in range(36):
        time.sleep(5)
        states = [c["attributes"]["assetDeliveryState"]["state"]
                  for c in call("GET", f"/v1/appScreenshotSets/{s['id']}/appScreenshots")["data"]]
        if "FAILED" in states:
            sys.exit(f"some screenshots failed processing: {states}")
        if states and all(x == "COMPLETE" for x in states):
            print("screenshots:", len(states), "processed")
            return
    print("screenshots still processing:", states)


if __name__ == "__main__":
    main()
