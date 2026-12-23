#!/usr/bin/env python3
"""Assemble the deployable site into _deploy/.

The Pages workflow used to upload the entire repo (`path: .`), which had two
real problems:

1. Weight. ~145 MB per deploy, most of it full-size original photos that no
   page references (the pages use the -640w/-1200w/-1920w derivatives), which
   made the artifact upload/publish slow and timeout-prone.
2. Exposure. Everything in the repo was publicly served — including
   docs/OWNER-VERIFICATION.md (internal notes on unverified business claims),
   build/sitedata.py (which will eventually carry the lead-form access key),
   README/DEPLOY docs, and config/. None of that belongs on the live site.

This script builds _deploy/ from a whitelist of site files plus exactly the
assets those files reference, found by scanning the built output itself —
not by guessing. Anything unreferenced stays out.

Run after build.py. The workflow uploads _deploy/ instead of the repo root.
"""
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "_deploy")

# Directories that are never part of the served site.
SKIP_DIRS = {".git", ".github", ".claude", "build", "docs", "config",
             "netlify", "node_modules", "_deploy", "__pycache__"}

# Root-level non-HTML files the site genuinely serves.
# office.webmanifest and office-sw.js make /office installable as a phone
# app (docs/OFFICE.md); the manifest also pulls in its icons via the scan.
# crm-sw.js is the Barta CRM's service worker (scope /crm, docs/CRM.md).
ROOT_FILES = ["robots.txt", "sitemap.xml", "site.webmanifest", "office.webmanifest",
              "office-sw.js", "crm-sw.js", "CNAME", "_redirects"]

# The Barta CRM's client app: plain ES modules and one stylesheet, served at
# /crm-app/... (docs/CRM.md). They hold no data and no secrets (every byte
# of customer data comes from the signed-in API); the pages that load them
# are functions. Every .js/.css/.svg under it always ships, the same way the
# GBP photo folder does, because no shipped page references them.
CRM_APP_DIR = "crm-app"
CRM_APP_EXT = (".js", ".css", ".svg")

# Assets that no page references but the live site must still host: the
# referral email template in docs/emails/ (docs/ is not shipped) loads its
# logo from the site, and it needs a flattened copy because dark-mode
# inboxes recolor backgrounds but not images, which hides the transparent
# site logo.
# IMG_4788.jpeg is the "Best of Delano Area 2026" graphic that the owner's
# already-sent email blast loads from the site root; it must stay at that
# exact path even though no page uses it (the homepage serves its own
# award-best-of-delano-2026 tiers).
EMAIL_ASSETS = ["assets/img/email-logo-bww.png", "IMG_4788.jpeg"]

# Photos for Google Business Profile posts (owner's request, October 2026).
# No page shows them, but Google fetches each post's photo from its public
# URL, so everything in this folder always ships.
GBP_POST_DIR = "assets/img/gbp"

# Any local asset path appearing anywhere in a shipped text file. Scanning the
# raw text (not just src/href) also catches srcset entries, poster attrs,
# inline style url(...) backgrounds, JSON-LD image fields, og:image absolute
# URLs (the assets/... substring still matches), and data-* attributes used by
# the Instagram lightbox.
ASSET_RE = re.compile(
    r"assets/[A-Za-z0-9_\-./]+?\.(?:jpe?g|png|webp|avif|svg|gif|ico|mp4|css|js|json|webmanifest|woff2?)",
    re.I)


def site_html_files():
    out = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames
                       if d not in SKIP_DIRS and not d.startswith(".")]
        for f in filenames:
            if f.endswith(".html"):
                out.append(os.path.relpath(os.path.join(dirpath, f), ROOT))
    return sorted(out)


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)

    ship = [p for p in site_html_files()]
    ship += [f for f in ROOT_FILES if os.path.exists(os.path.join(ROOT, f))]
    # The ITF Free Font License must travel with the self-hosted font files;
    # no page references it, so the asset scan alone would drop it.
    if os.path.exists(os.path.join(ROOT, "assets/fonts/FFL.txt")):
        ship.append("assets/fonts/FFL.txt")
    # and Poppins' (the CRM's font: SIL Open Font License)
    if os.path.exists(os.path.join(ROOT, "assets/fonts/Poppins-OFL.txt")):
        ship.append("assets/fonts/Poppins-OFL.txt")
    ship += [f for f in EMAIL_ASSETS if os.path.exists(os.path.join(ROOT, f))]
    gbp_dir = os.path.join(ROOT, GBP_POST_DIR)
    if os.path.isdir(gbp_dir):
        ship += [f"{GBP_POST_DIR}/{n}" for n in sorted(os.listdir(gbp_dir)) if n.lower().endswith((".jpg", ".jpeg", ".png"))]

    crm_dir = os.path.join(ROOT, CRM_APP_DIR)
    if os.path.isdir(crm_dir):
        for dirpath, dirnames, filenames in os.walk(crm_dir):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            for n in sorted(filenames):
                if n.endswith(CRM_APP_EXT) and not n.startswith("."):
                    ship.append(os.path.relpath(os.path.join(dirpath, n), ROOT).replace(os.sep, "/"))

    # Fixpoint scan: shipped text files reference assets; referenced .css/.js
    # may reference further assets of their own.
    referenced, queue, scanned = set(), list(ship), set()
    while queue:
        rel = queue.pop()
        if rel in scanned:
            continue
        scanned.add(rel)
        full = os.path.join(ROOT, rel)
        if not os.path.exists(full):
            continue
        if not rel.endswith((".html", ".css", ".js", ".webmanifest", ".xml", ".txt", ".json")):
            continue
        try:
            text = open(full, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        for m in ASSET_RE.findall(text):
            m = m.replace("\\/", "/")
            if m not in referenced:
                referenced.add(m)
                queue.append(m)

    missing = sorted(r for r in referenced
                     if not os.path.exists(os.path.join(ROOT, r)))
    to_copy = sorted(set(ship) | (referenced - set(missing)))

    total = 0
    for rel in to_copy:
        src = os.path.join(ROOT, rel)
        dst = os.path.join(OUT, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)
        total += os.path.getsize(src)

    print(f"_deploy: {len(to_copy)} files, {total/1e6:.1f} MB "
          f"({len(referenced)} referenced assets)")
    if missing:
        # Referenced-but-absent files 404 on the live site exactly as they
        # would from a full-repo upload, so warn loudly rather than fail —
        # but list every one so it can't hide.
        print(f"WARNING: {len(missing)} referenced files missing on disk:")
        for r in missing:
            print("   ", r)
    return 0


if __name__ == "__main__":
    sys.exit(main())
