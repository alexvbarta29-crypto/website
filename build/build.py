#!/usr/bin/env python3
"""
Barta Window Washing, static site generator.
Run from repo root:  python3 build/build.py
Outputs HTML pages, sitemap, robots, manifest, and placeholder imagery.
"""
import hashlib, json, os, posixpath, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import city_pages as CP
from sitedata import (CITY_PAGES, LIVE_CITY_PAGES, city_page_path,
                      BIZ, SERVICES, AREAS, COUNTIES, SERVICE_AREA_VIEW, CTA_PHOTOS,
                      CTA_PINNED_PHOTOS, REVIEWS, SERVICE_REVIEW_WORDS, TEAM, TEAM_PHOTO, TEAM_PHOTO_NAMES, AWARD, POSTS, FAQS, HOME_SERVICES,
                      ZIP_CODES, IMAGE_ALT, IMAGE_FOCAL, PROMO_PLANS,
                      XMAS_PHOTO_ALT, XMAS_DEAL_DEADLINES,
                      XMAS_DEAL_SEASON_START)
from icons import icon
import components as C
import schema as S
import referral_pages as RP
import referral_admin_page as RAP
import giveaway_pages as GP

PAGES = []  # (relpath, slug, lastmod, priority) for sitemap
WRITTEN = []  # relpath of every page written this build (clean_urls())

def load_reviews_widget(filename="google-reviews-embed.html"):
    """Return the Google reviews embed code if the owner has pasted one,
    else '' so pages fall back to curated review cards."""
    import re
    p = os.path.join(ROOT, "config", filename)
    if not os.path.exists(p):
        return ""
    raw = open(p, encoding="utf-8").read()
    # Ignore the instructional HTML comment(s), only real markup counts.
    stripped = re.sub(r"<!--.*?-->", "", raw, flags=re.S).strip()
    return raw if stripped else ""

# Homepage teaser uses one widget; the standalone Reviews page uses another
# (e.g. a compact carousel on the homepage vs. a full grid on reviews.html).
REVIEWS_WIDGET = load_reviews_widget("google-reviews-embed.html")
REVIEWS_WIDGET_PAGE = load_reviews_widget("google-reviews-embed-reviews-page.html") or REVIEWS_WIDGET

# Every local image URL a page uses gets a short fingerprint of the file's
# contents (assets/img/x.jpg -> assets/img/x.jpg?v=3f9a2c1b0d). netlify.toml
# tells browsers to keep /assets/* for a year without re-checking, which is
# only safe if an edited photo gets a new URL: re-saving a photo under the
# same name (blurring a house number, re-encoding at higher quality) changes
# its fingerprint, so every browser fetches the new version immediately
# instead of showing its cached copy for up to a year. Applied in write(), so
# it covers src, srcset, preload hints, inline background url()s, og:image
# and JSON-LD alike. Matches end at a quote, space, comma, paren or "&", so a
# URL that already carries a query string is left alone; other sites' URLs
# and paths with no file on disk are skipped.
_ASSET_URL_RE = re.compile(
    r'(https?://[^/"\'\s]+/)?(assets/[A-Za-z0-9_\-./]+?\.(?:jpe?g|png|webp|avif|gif|svg|ico))(?=["\'\s),&<])',
    re.I)
_ASSET_HASHES = {}

def _asset_fingerprint(rel):
    if rel not in _ASSET_HASHES:
        path = os.path.join(ROOT, rel)
        if os.path.isfile(path):
            with open(path, "rb") as f:
                _ASSET_HASHES[rel] = hashlib.md5(f.read()).hexdigest()[:10]
        else:
            _ASSET_HASHES[rel] = None
    return _ASSET_HASHES[rel]

def _fingerprint_asset_urls(html):
    own_host = BIZ["domain"].rstrip("/") + "/"
    def sub(m):
        host, rel = m.group(1), m.group(2)
        if host and host.lower() != own_host.lower():
            return m.group(0)
        fp = _asset_fingerprint(rel)
        return f"{m.group(0)}?v={fp}" if fp else m.group(0)
    return _ASSET_URL_RE.sub(sub, html)

def write(relpath, html, slug=None, priority="0.7"):
    path = os.path.join(ROOT, relpath)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    html = _fingerprint_asset_urls(html)
    with open(path, "w", encoding="utf-8") as f:
        f.write(html)
    if relpath not in WRITTEN:
        WRITTEN.append(relpath)
    # Pages whose <meta name="robots"> says noindex (legal/utility pages, PPC
    # landing pages) are deliberately excluded from the sitemap, a sitemap
    # entry for a noindexed URL is a direct contradiction search engines flag.
    if 'name="robots" content="noindex' not in html:
        PAGES.append((relpath, slug if slug is not None else relpath, priority))

def _jpeg_size(path):
    """Pure-stdlib JPEG pixel-size reader (scans SOF0/2/etc. markers), used
    when Pillow isn't installed so a missing dependency can't silently write
    a wrong, hardcoded aspect ratio into width/height attributes (that's a
    real CLS/layout-shift bug, not just a cosmetic one)."""
    with open(path, "rb") as f:
        data = f.read()
    if data[0:2] != b"\xff\xd8":
        return None
    i = 2
    sof_markers = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
                   0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
    while i < len(data) - 9:
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        if marker in sof_markers:
            h = (data[i + 5] << 8) + data[i + 6]
            w = (data[i + 7] << 8) + data[i + 8]
            return (w, h)
        seg_len = (data[i + 2] << 8) + data[i + 3]
        i += 2 + seg_len
    return None

_IMG_SIZE_CACHE = {}
def _img_size(relpath, default=(1125, 1500)):
    """Real pixel dimensions of an assets/img file, used for the hero <img>'s
    width/height attributes (correct aspect-ratio hint, no invented numbers).
    Tries Pillow first, then a dependency-free JPEG header read, and only
    falls back to `default` if the file is genuinely missing or unreadable
   , this should never fail the build, but should also never silently
    report the wrong aspect ratio for a file that does exist."""
    if relpath in _IMG_SIZE_CACHE:
        return _IMG_SIZE_CACHE[relpath]
    full = os.path.join(ROOT, relpath)
    size = default
    try:
        from PIL import Image
        with Image.open(full) as im:
            size = im.size
    except Exception:
        try:
            jpeg_size = _jpeg_size(full)
            if jpeg_size:
                size = jpeg_size
        except Exception:
            pass
    _IMG_SIZE_CACHE[relpath] = size
    return size

def _hero_picture_html(root, image_path, hero_pos=None, img_class="svc-hero-img", alt="",
                       sizes="100vw", hero_m=None):
    """Responsive hero <picture>: WebP source + JPG fallback, each with a
    640w/1200w srcset (see generate_hero_variants()) so a phone downloads the
    small file and only one image request happens either way, never both a
    CSS background and an <img>. Falls back to the single full-resolution
    image (previous behavior) if the responsive variants haven't been
    generated for some reason, so a missing Pillow install can't break a page.
    hero_pos=None omits the inline object-position style, leaving cropping to
    the page's own CSS (including any @media override), used by the
    homepage hero, whose .hero-bg-img rule already handles this responsively.
    Every -<N>w variant found on disk becomes a srcset candidate, so an
    above-1200 tier (the 1920w homepage/gallery heroes, or a native-width
    tier for a source that lands between 1200 and 1920) is picked up
    automatically without this function needing to know the widths.

    hero_m sets a phone-only framing (max-width 760px), for photos whose
    desktop crop lands badly on a tall phone screen: {"pos": "76% 34%"}
    re-aims the crop, and "zoom": 1.4 enlarges the photo by that factor,
    anchored at the bottom (the phone sizes value grows to match so the
    zoomed photo stays sharp). "image" swaps in a different photo on phones
    only, through <source media> ahead of the desktop sources, so a phone
    downloads just that one; "pos" then aims it. See .has-pos-m /
    .has-zoom-m in styles.css."""
    # "35%" anchors vertically (centred across); "40% 35%" sets both axes,
    # for landscape photos a phone-width hero crops from the sides.
    if hero_pos and " " in hero_pos.strip():
        css = f"object-position:{hero_pos}"
    else:
        css = f"object-position:50% {hero_pos}" if hero_pos else ""
    if hero_m:
        img_class += " has-pos-m"
        css += f";--pos-m:{hero_m['pos']}"
        if hero_m.get("zoom"):
            img_class += " has-zoom-m"
            css += f";--zoom-m:{hero_m['zoom']}"
            sizes = f"(max-width: 760px) {round(200 * hero_m['zoom'])}vw, {sizes}"
    style = f'style="{css.lstrip(";")}"' if css else ""
    stem = image_path.rsplit(".", 1)[0]
    variants_exist = all(
        os.path.exists(os.path.join(ROOT, f"{stem}-{w}w.{fmt}"))
        for w in (640, 1200) for fmt in ("webp", "jpg"))
    if not variants_exist:
        w, h = _img_size(image_path)
        return C.picture(root, image_path, alt, img_class=img_class,
                          extra_attrs=f'width="{w}" height="{h}" fetchpriority="high" decoding="async" {style}')
    # Only widths present as BOTH webp and jpg are offered, so the two srcsets
    # always stay in lockstep and no browser can be sent to a missing file.
    import glob as _g, re as _re
    widths = sorted(
        w for w in {
            int(m.group(1))
            for p in _g.glob(os.path.join(ROOT, f"{stem}-*w.jpg"))
            for m in [_re.search(r"-(\d+)w\.jpg$", p)] if m
        }
        if os.path.exists(os.path.join(ROOT, f"{stem}-{w}w.webp")))
    webp_srcset = ", ".join(f"{root}{stem}-{w}w.webp {w}w" for w in widths)
    jpg_srcset = ", ".join(f"{root}{stem}-{w}w.jpg {w}w" for w in widths)
    # AVIF leads when generate_avif_versions() has cut the ladder for this
    # stem; the same widths and sizes keep the browser's rung choice
    # identical, only the format (and bytes) change. WebP and JPG remain
    # untouched behind it as fallbacks.
    avif_widths = C.avif_ladder(stem, widths)
    avif_source = ""
    if avif_widths:
        avif_srcset = ", ".join(f"{root}{stem}-{w}w.avif {w}w" for w in avif_widths)
        avif_source = f'<source type="image/avif" srcset="{avif_srcset}" sizes="{sizes}">'
    default_w = f"{widths[-1]}w"
    w_img, h_img = _img_size(f"{stem}-{default_w}.jpg")
    phone_sources = ""
    if hero_m and hero_m.get("image"):
        m_stem = hero_m["image"].rsplit(".", 1)[0]
        m_widths = sorted(
            w for w in {
                int(m.group(1))
                for p in _g.glob(os.path.join(ROOT, f"{m_stem}-*w.jpg"))
                for m in [_re.search(r"-(\d+)w\.jpg$", p)] if m
            }
            if os.path.exists(os.path.join(ROOT, f"{m_stem}-{w}w.webp")))
        if m_widths:
            phone_sources = "".join(
                f'<source media="(max-width: 760px)" type="image/{t}" '
                f'srcset="{", ".join(f"{root}{m_stem}-{w}w.{ext} {w}w" for w in m_widths)}" sizes="100vw">'
                for t, ext in (("webp", "webp"), ("jpeg", "jpg")))
    return (f'<picture>{phone_sources}{avif_source}'
            f'<source type="image/webp" srcset="{webp_srcset}" sizes="{sizes}">'
            f'<img class="{img_class}" src="{root}{stem}-{default_w}.jpg" '
            f'srcset="{jpg_srcset}" sizes="{sizes}" '
            f'alt="{alt}" width="{w_img}" height="{h_img}" fetchpriority="high" decoding="async" {style}>'
            f'</picture>')

BASE_SCHEMA = [S.local_business(), S.organization(), S.website()]

# Only the six primary-tier cities get their own page. The 31 extended-area
# communities are still named on service-areas.html (and counted in the
# coverage copy) but no longer have a page of their own: 37 city pages that
# were 85-98% identical to each other is the doorway-page pattern Google
# targets, and consolidating concentrates the ranking signal on the cities
# the business actually operates out of.
PRIMARY_AREAS = [a for a in AREAS if a["tier"] == "primary"]
EXTENDED_AREAS = [a for a in AREAS if a["tier"] != "primary"]
PRIMARY_SLUGS = {a["slug"] for a in PRIMARY_AREAS}
# Towns whose window-cleaning city page (build/city_pages.py) has replaced
# their old areas/ page ("replaces_area" in CITY_PAGES). The old page is no
# longer built, its URL 301s to the city page (build_redirects), and every
# internal link goes through area_href() so none point at the old address.
REPLACED_AREAS = {c["slug"]: c for c in LIVE_CITY_PAGES if c.get("replaces_area")}

def area_href(slug, root):
    if slug in REPLACED_AREAS:
        return root + city_page_path(REPLACED_AREAS[slug])
    return f"{root}areas/{slug}.html"

TITLE_MAX = 60  # Google truncates search-result titles around here

def seo_title(core):
    """Page <title> kept under TITLE_MAX so search results don't cut it off
    mid-word. Appends the full brand when it fits and falls back to the short
    "Barta" form when it doesn't, losing part of the brand name is better
    than losing the end of the page's actual subject. Only affects <title>;
    on-page H1s are set separately and are unchanged."""
    full = f"{core} | {BIZ['name']}"
    if len(full) <= TITLE_MAX:
        return full
    short = f"{core} | Barta"
    return short if len(short) <= TITLE_MAX else core

def stars_row():
    return '<span class="stars">' + icon('star') * 5 + '</span>'

# ===========================================================================
# HOMEPAGE
# ===========================================================================
def _home_video_html():
    """Homepage ad video (16:9). Hash in the URL because /assets/ is cached immutable."""
    import hashlib
    src = "assets/video/barta-ad.mp4"
    path = os.path.join(ROOT, src)
    if not os.path.exists(path):
        return ""
    with open(path, "rb") as f:
        vfp = hashlib.md5(f.read()).hexdigest()[:10]
    # Its own section, on the same soft red glow as the reviews (owner's
    # request, October 2026), with the video in a frosted-glass frame.
    return f"""<section class="home-video-section glow-red">
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow" style="justify-content:center">Watch</span>
        <h2>What to Expect</h2>
        <p>A quick look at how we take care of your home, start to finish.</p>
      </div>
      <div class="home-video reveal">
        <video controls playsinline preload="none" poster="assets/video/barta-ad-poster.jpg?v={vfp}"
          src="{src}?v={vfp}" aria-label="Barta Window Washing video"></video>
      </div>
    </div>
  </section>"""


# The 4-step process photos: back to the original four (owner, November
# 2026), each showing its own step: mopping, hand-scrubbing, squeegeeing,
# hand-detailing the frame. (They'd been swapped for October 2026 shoot
# photos, which don't show those steps.)
PROCESS_MOP_IMG = "assets/img/svc-mop-window.jpg"
PROCESS_SCRUB_IMG = "assets/img/svc-hand-scrubbing.jpg"
PROCESS_SQUEEGEE_IMG = "assets/img/svc-interior-window-cleaning.jpg"
PROCESS_DETAIL_IMG = "assets/img/svc-detail-frame.jpg"


def _hero_preload(image, sizes):
    """<link rel=preload> for a page-top photo, placed ahead of the font
    preloads (owner, November 2026: on a first visit the homepage photo
    arrived ~3s late on a phone connection, queued behind the fonts, leaving
    a grey-to-white hero). Same AVIF ladder and sizes as its <picture>, so
    the browser fetches exactly the file the <img> will use, once."""
    import glob as _g, re as _re
    stem = image.rsplit(".", 1)[0]
    widths = sorted(int(m.group(1)) for f in _g.glob(os.path.join(ROOT, stem + "-*w.avif"))
                    for m in [_re.search(r"-(\d+)w\.avif$", f)] if m)
    if not widths:
        return ""
    srcset = ", ".join(f"{stem}-{w}w.avif {w}w" for w in widths)
    return (f'<link rel="preload" as="image" type="image/avif" imagesrcset="{srcset}" '
            f'imagesizes="{sizes}" fetchpriority="high">\n')

def _hero_placeholder_css(image):
    """Inline CSS painting a tiny, pre-blurred copy of a page-top photo
    (about 1 KB) as the hero's own background, so the photo's colours are
    there at first paint and the sharp image simply sharpens on top of it,
    instead of a pale gradient while it downloads."""
    import base64, io
    try:
        from PIL import Image, ImageFilter
        with Image.open(os.path.join(ROOT, image)) as im:
            im = im.convert("RGB")
            im.thumbnail((48, 48))
            im = im.filter(ImageFilter.GaussianBlur(1.2))
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=55, optimize=True)
        uri = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        return f"background-image:url({uri})"
    except Exception as e:
        print(f"  (hero placeholder skipped for {image}: {e})")
        return ""

def build_home():
    depth = 0
    # On the 4-column desktop grid a last row of two would leave two empty
    # slots, so those two cards span two columns each, mirroring the two
    # featured cards on the top row. (Tablets and phones are 2 columns, where
    # an even count already fills every row.)
    regular = [it["label"] for it in HOME_SERVICES if not it.get("featured")]
    wide = set(regular[-2:]) if len(regular) % 4 == 2 else set()
    svc_cards = "".join(C.picture_card(dict(item, wide=item["label"] in wide), depth, i)
                        for i, item in enumerate(HOME_SERVICES))

    reviews_html = "".join(C.review_card(*r, delay=i % 3) for i, r in enumerate(REVIEWS[:6]))
    process_steps = [
        ("01", "Mop", PROCESS_MOP_IMG,
         "We start by mopping down every window with our T-bar scrubbers, working a cleaning solution into the glass to lift dirt, dust, pollen, and grime off the surface and get each pane ready for a deeper clean.", None),
        ("02", "Scrub", PROCESS_SCRUB_IMG,
         "Next, we scrub the glass by hand with our industrial-grade abrasives, going after the more aggressive buildup, silicone, putty overspray, baked-on bug residue, that a simple wash won't touch, without ever scratching the glass.", None),
        ("03", "Squeegee", PROCESS_SQUEEGEE_IMG,
         "Then we squeegee the window from edge to edge, pulling every last drop of water and solution off the glass so nothing is left behind to dry into streaks or spots.", None),
        ("04", "Detail", PROCESS_DETAIL_IMG,
         "Finally, we hand-detail the glass, frames, and sills, wiping down every edge and corner so the window looks brand new, not just clean, before we move on to the next one.", None),
    ]
    process_slider_html = C.process_slider(process_steps, depth)
    # Never cropped: the graphic has lettering right up to its edges, so the
    # box takes the image's own 4:5 shape instead of an object-fit crop.
    award_picture = C.picture("", AWARD["image"], AWARD["alt"],
                              extra_attrs='loading="lazy" decoding="async"',
                              sizes="(max-width: 520px) calc(100vw - 40px), 440px")

    why = [
        ("shield", "Fully insured", "Full insurance coverage on every job. Your home and our team are always protected."),
        ("home", "Locally &amp; family owned", "Born and based in Delano. We treat your home like a neighbor's, because you are one."),
        ("leaf", "Safe, eco-friendly methods", "Biodegradable solutions and the right pressure for every surface. Safe for your family, pets, and landscaping."),
        ("award", "Obsessed with detail", "Sills, tracks, screens, downspouts, we sweat the details most companies skip."),
        ("clock", "On time, every time", "We respect your schedule with confirmed windows, text updates, and crews that show up when we say."),
        ("check-circle", "100% satisfaction guarantee", "If any part of your service isn't perfect, we return and re-clean it free. No hassle, no fine print."),
    ]
    why_html = "".join(
        f'<div class="feature reveal" data-delay="{i%3}"><span class="ic">{icon(ic)}</span><div><h3>{t}</h3><p>{d}</p></div></div>'
        for i, (ic, t, d) in enumerate(why))

    # Recurring-plan savings cards ("Save money with every service")
    promo_cards = C.promo_plan_cards(depth)

    ba_html = "".join(
        f'<div class="reveal" data-delay="{i}">{C.ba_slider(depth=depth, name=n)}</div>'
        for i, n in enumerate(["ba1", "ba3"]))

    home_faqs = FAQS[:5]
    schema = BASE_SCHEMA + [S.faq_schema(home_faqs)]

    html = C.head(
        title=seo_title("Window &amp; Exterior Cleaning in Delano, MN"),
        desc="Professional window and exterior cleaning based in Delano and serving the western Twin Cities. Explore our services and request a free quote.",
        slug="index.html", depth=depth, schema=schema,
        canonical=BIZ["domain"] + "/", uses_reviews_widget=True,
        og_image="assets/img/hero-home-main.jpg", inline_critical=True,
        lcp_preload=_hero_preload("assets/img/hero-home-main.jpg", "(max-width: 760px) 135vw, 100vw"))
    html += C.nav(depth)
    # The hero img's layout box is 100vw, but it renders object-fit: cover
    # over 100svh, so a portrait phone shows only the middle ~third of the
    # file's width scaled to ~viewport-height x 1.55 (~340vw). Declaring the
    # full cover width made phones pull the 2560/3200w tiers (~320-520 KiB,
    # the dominant LCP request); declaring the bare 100vw box picked 828w
    # and the owner found the visible crop noticeably blurry. 135vw is the
    # tuned midpoint: a 412px phone selects 1200w at 1.75x density and
    # 1600w at 2.6-3x — sharp at normal viewing (~1.4-1.9x upscale in the
    # visible slice) for a third of the old bytes. Desktop stays 100vw.
    hero_picture = _hero_picture_html("", "assets/img/hero-home-main.jpg", img_class="hero-bg-img",
                                       alt="A Barta Window Washing technician squeegeeing a home's exterior windows",
                                       sizes="(max-width: 760px) 135vw, 100vw")
    html += f"""
<main id="main">
  <!-- HERO -->
  <section class="hero hero-photo-full" style="{_hero_placeholder_css('assets/img/hero-home-main.jpg')}">
    {hero_picture}
    <div class="hero-overlay"></div>
    <div class="container">
      <div class="hero-content reveal in">
        {C.google_badge(depth, bare=True)}
        <h1>Dirty Windows?<br>We can <em>fix that.</em></h1>
        <p class="lead">Professional window and exterior cleaning based in Delano and serving communities throughout the western Twin Cities.</p>
        <div class="hero-actions hero-actions--home">
          <a class="btn btn-lg" href="get-quote.html">Get Your Free Quote {icon('arrow')}</a>
        </div>
      </div>
    </div>
  </section>

  <!-- SERVICES (straight after hero) -->
  <section id="services">
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow" style="justify-content:center">Services</span>
        <h2>Our Services</h2>
      </div>
      <div class="svc-grid">{svc_cards}</div>
    </div>
  </section>

  <!-- AD VIDEO -->
  {_home_video_html()}

  <!-- PLANS / SAVINGS -->
  <section class="bg-mist bg-fade">
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow" style="justify-content:center">Membership Savings</span>
        <h2>Save money with every service</h2>
        <p>Join a recurring plan and save on every visit, the more often we come, the more you save.</p>
      </div>
      <div class="promo-grid">{promo_cards}</div>
    </div>
  </section>

  <!-- PROCESS -->
  <section>
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow">How it works</span>
        <h2>Our 4-step process</h2>
        <p>Every job follows the same disciplined routine, mop, scrub, squeegee, detail, for a streak-free finish, every time.</p>
      </div>
      {process_slider_html}
    </div>
  </section>

  <!-- REVIEWS (Google): frosted-glass cards over soft brand glows -->
  <section{' class="rv-glass glow-red"' if C.GOOGLE_REVIEWS else ""}>
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow" style="justify-content:center">See what your</span>
        <h2>Neighbors are saying</h2>
      </div>
      {C.google_reviews(depth, limit=12) or C.reviews_block(REVIEWS_WIDGET, reviews_html, depth)}
    </div>
  </section>

  <!-- AWARD -->
  <section class="bg-deep award-section">
    <div class="container">
      <div class="award-split">
        <div class="award-media reveal">{award_picture}</div>
        <div class="award-copy reveal" data-delay="1">
          <span class="eyebrow">Best of Delano Area 2026</span>
          <h2>Voted Best Cleaner by our neighbors</h2>
          <p>Thank you, Delano! Our neighbors voted {BIZ['name']} Best Cleaner in Best of Delano Area 2026.
            We started this business right here in town, and we're grateful to every customer who trusts us with their home.</p>
          <a class="btn btn-lg" href="get-quote.html">Get Your Free Quote {icon('arrow')}</a>
        </div>
      </div>
    </div>
  </section>

  <!-- BEFORE / AFTER -->
  <section class="bg-mist bg-fade">
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow">See the difference</span>
        <h2>Before &amp; After Results</h2>
        <p>Drag the slider to compare the before and after results.</p>
      </div>
      <div class="grid cols-2 job-grid-2">{ba_html}</div>
    </div>
  </section>

  <!-- FOLLOW ALONG -->
  <section id="photos">
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow" style="justify-content:center">Follow along</span>
        <h2>Follow along with us</h2>
      </div>
      {C.instagram_carousel(depth)}
      <div class="follow-socials reveal">
        <a href="{BIZ['facebook']}" aria-label="Facebook" target="_blank" rel="noopener">{icon('facebook')}</a>
        <a href="{BIZ['instagram']}" aria-label="Instagram" target="_blank" rel="noopener">{icon('instagram')}</a>
        <a href="{BIZ['tiktok']}" aria-label="TikTok" target="_blank" rel="noopener">{icon('tiktok')}</a>
      </div>
    </div>
  </section>

  <!-- AREAS -->
  <section>
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow">Areas we serve</span>
        <h2>Proudly cleaning Delano &amp; the western Twin Cities</h2>
      </div>
      {county_areas_block(depth)}
      <div class="center mt-4"><a class="btn btn-ghost" href="service-areas.html">View All Service Areas {icon('arrow')}</a></div>
    </div>
  </section>

  <!-- FAQ -->
  <section class="bg-mist bg-fade-top">
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow">Good to know</span>
        <h2>Frequently asked questions</h2>
        <p>Everything you need to feel confident booking with Barta.</p>
      </div>
      {C.faq_block(home_faqs)}
      <div class="center mt-4"><a class="btn btn-ghost" href="faqs.html">View all FAQs {icon('arrow')}</a></div>
    </div>
  </section>

  {C.cta_band(depth, text="Join homeowners across Delano and the western Twin Cities who trust Barta for spotless, stress-free exterior cleaning. Get your free quote today.")}
</main>
"""
    html += C.page_end(depth)
    write("index.html", html, slug="", priority="1.0")

# ===========================================================================
# SERVICE PAGES
# ===========================================================================
# Three natural, non-identical service-area write-ups grouped by service
# family, each linking a genuinely useful subset of real area pages (never
# a long city/ZIP list) plus the service-areas hub. svc_lower is filled in
# per page; the area links themselves come from _service_area_links().
_SERVICE_AREA_TEMPLATES = {
    # Every family ends on {hub_view_all}, "View all communities we serve." , 
    # for a single consistent anchor-text pattern sitewide.
    "glass": "Barta is based in Delano, MN, and provides {svc_lower} for homes throughout the western Twin Cities, including {a1}, {a2}, {a3}, and {a4}. {hub_view_all}",
    # The main window-cleaning page, which also carries the "We also serve"
    # sentence naming every other city page, so only the home base is linked
    # here and no town is named twice.
    "glass3": "Barta is based in {a1}, MN, and provides {svc_lower} for homes throughout the western Twin Cities. {hub_view_all}",
    "wash": "Based in Delano, Barta brings {svc_lower} to homes across the western Twin Cities metro, from {a1} and {a2} to {a3} and {a4}. {hub_view_all}",
    "specialty": "Barta is based in Delano and serves homeowners and businesses throughout the western Twin Cities, including {a1}, {a2}, {a3}, and {a4}. {hub_view_all}",
}
_SERVICE_AREA_FAMILY = {
    "exterior-window-cleaning": ("glass3", ("delano",)),
    "interior-window-cleaning": ("glass", ("plymouth", "medina", "st-michael", "buffalo")),
    "track-detailing": ("glass", ("plymouth", "medina", "st-michael", "buffalo")),
    "screen-cleaning": ("glass", ("plymouth", "medina", "st-michael", "buffalo")),
    "gutter-cleaning": ("wash", ("buffalo", "mound", "medina", "delano")),
    "solar-panel-cleaning": ("specialty", ("plymouth", "medina", "mound", "st-michael")),
    "commercial-cleaning": ("specialty", ("plymouth", "medina", "st-michael", "mound")),
    "christmas-light-installation": ("specialty", ("plymouth", "medina", "mound", "st-michael")),
}
# Primary-tier only, these are the cities that still have their own page.
_AREA_LABELS = {"plymouth": "Plymouth", "medina": "Medina", "mound": "Mound",
                "buffalo": "Buffalo", "delano": "Delano", "st-michael": "St. Michael"}

def _service_area_section(svc, depth):
    root = C.rel(depth)
    family, area_slugs = _SERVICE_AREA_FAMILY.get(svc["slug"], ("specialty", ("plymouth", "medina", "mound", "buffalo")))
    links = [f'<a href="{area_href(slug, root)}">{_AREA_LABELS[slug]}</a>' for slug in area_slugs]
    hub_view_all = f'<a href="{root}service-areas.html">View all communities we serve.</a>'
    text = _SERVICE_AREA_TEMPLATES[family].format(
        svc_lower=svc["name"].lower(), hub_view_all=hub_view_all,
        **{f"a{i}": link for i, link in enumerate(links, 1)})
    # The main window-cleaning page also names the towns with their own
    # city page (build/city_pages.py), each linked once its page is live.
    if svc["slug"] == "exterior-window-cleaning" and CITY_PAGES:
        def town(c):
            if c.get("live"):
                return f'<a href="{root}{city_page_path(c)}">{c["city"]}</a>'
            if c["slug"] in PRIMARY_SLUGS:  # its areas/ page, until the city page replaces it
                return f'<a href="{area_href(c["slug"], root)}">{c["city"]}</a>'
            return c["city"]
        towns = [town(c) for c in sorted(CITY_PAGES, key=lambda c: c["city"]) if c["slug"] not in area_slugs]
        sentence = f"We also serve {', '.join(towns[:-1])}, {towns[-1]} and the surrounding West Metro."
        if len(towns) == 1:
            sentence = f"We also serve {towns[0]} and the surrounding West Metro."
        text = text.replace(hub_view_all, sentence + " " + hub_view_all)
    return f"""
  <section class="bg-mist">
    <div class="container">
      <div class="prose" style="max-width:760px;margin-inline:auto;text-align:center">
        <span class="eyebrow" style="justify-content:center">Where we work</span>
        <h2 class="mt-1">Serving Delano &amp; the western Twin Cities</h2>
        <p class="mt-2">{text}</p>
      </div>
    </div>
  </section>"""

def _xmas_garland_svg(cls="", wire="rgba(255,255,255,.45)", uid="d", uid_m="m",
                      width=1200, swags=8):
    """Draped string-light garland, used across the top of the Christmas
    Lights hero and again on the light-background promo and how-it-works
    sections (with a dark wire so the cord stays visible). Two variants of
    the same string (a phone shows fewer, larger swags than a desktop) so
    the bulbs keep their shape at any width instead of being stretched or
    squeezed by preserveAspectRatio. uids keep gradient ids unique across
    every copy on the page."""
    return (f'<div class="xmas-garland{cls}" aria-hidden="true">'
            f'<span class="g-desktop">{C.xmas_garland_svg(width=width, swags=swags, wire=wire, uid=uid)}</span>'
            f'<span class="g-mobile">{C.xmas_garland_svg(width=480, swags=3, wire=wire, uid=uid_m)}</span>'
            "</div>")

# The cord color garlands use when strung over a light background (the hero
# variant keeps its translucent-white wire against the photo).
_XMAS_DARK_WIRE = "rgba(23,74,52,.38)"

def _xmas_snow_seed(count=60):
    """Falling-snow flakes for the Christmas page header: (left %, size px,
    fall seconds, start delay s, sideways drift px, opacity). Generated by a
    fixed pseudo-random sequence so every rebuild produces identical HTML.
    Lefts are spread in even bands so the snow covers the whole width; the
    bigger (nearer) flakes fall faster and brighter, the small ones drift
    slowly and fainter, which reads as depth. Negative delays start every
    flake part-way down, so the header is already snowing on page load."""
    state = 20261010
    def rnd():
        nonlocal state
        state = (state * 1103515245 + 12345) % 2147483648
        return state / 2147483648
    flakes = []
    for i in range(count):
        left = round((i + rnd()) * 100 / count, 1)
        size = 2 + int(rnd() ** 1.6 * 5)            # mostly small, some up to 6px
        dur = round(17 - size * 1.5 + rnd() * 3, 1)  # 8-17s, nearer flakes faster
        delay = -round(rnd() * dur, 1)
        drift = int((rnd() - .5) * 80)
        opacity = round(.45 + size * .09 + rnd() * .08, 2)
        flakes.append((left, size, dur, delay, drift, min(opacity, .98)))
    return flakes

_XMAS_SNOW_SEED = _xmas_snow_seed()

def _xmas_snow():
    """The falling-snow layer drifting down over the header photo."""
    spans = "".join(
        f'<span style="left:{left}%;width:{size}px;height:{size}px;opacity:{op};'
        f'animation-duration:{dur}s;animation-delay:{delay}s;--drift:{drift}px"></span>'
        for left, size, dur, delay, drift, op in _XMAS_SNOW_SEED)
    return f'<div class="xmas-snow" aria-hidden="true">{spans}</div>'

def _ordinal(n):
    """1 -> '1st', 2 -> '2nd', 11 -> '11th', 22 -> '22nd'."""
    suffix = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"

def build_service(svc):
    depth = 1
    root = C.rel(depth)
    checkbox_slug = C.SERVICE_SLUG_TO_LABEL.get(svc["slug"], svc["slug"])
    benefits_html = "".join(
        f'<li>{icon("check-circle")} <span><strong>{t}:</strong> {d}</span></li>' for t, d in svc["benefits"])
    includes_html = "".join(f'<li>{icon("check-circle")} {x}</li>' for x in svc["includes"])
    # Homepage-style process slideshow, shown only for exterior/interior window
    # cleaning (the two pages the process actually differs meaningfully for);
    # every other service page skips this section entirely.
    _wc_step_imgs = [PROCESS_MOP_IMG, PROCESS_SCRUB_IMG,
                     PROCESS_SQUEEGEE_IMG, PROCESS_DETAIL_IMG]
    _has_process = svc["slug"] in ("exterior-window-cleaning", "interior-window-cleaning")
    slider_steps = []
    if _has_process:
        for i, (t, d) in enumerate(svc.get("process", [])):
            img = _wc_step_imgs[i] if i < len(_wc_step_imgs) else None
            slider_steps.append((f"{i+1:02d}", t, img, d, svc["icon"]))
    process_section = ""
    if slider_steps:
        process_section = f"""
  <section>
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow">How it works</span>
        <h2>Our {svc['name'].lower()} process</h2>
      </div>
      {C.process_slider(slider_steps, depth)}
    </div>
  </section>"""
    reviews_html = "".join(C.review_card(*r, delay=i % 3) for i, r in enumerate(REVIEWS[:6]))

    # Christmas Light Installation is its own thing: no membership plans (a
    # seasonal, once-a-year job doesn't have a recurring-visit discount), and
    # a lighter, more character-driven "how it works" + benefits section , 
    # an inline numbered flow and an icon+text list rather than card grids , 
    # right under the hero.
    is_xmas = svc["slug"] == "christmas-light-installation"
    xmas_extra = ""
    if is_xmas:
        _xmas_tone = lambda i: "xmas-red" if i % 2 == 0 else "xmas-green"
        step_items = "".join(
            f'<div class="xmas-step reveal" data-delay="{i%3}">'
            f'<span class="step-num {_xmas_tone(i)}">{i+1}</span>'
            f'<h3>{t}</h3><p>{d}</p></div>'
            for i, (t, d) in enumerate(svc.get("experience_steps", [])))
        benefit_icons = ["sparkle", "gift", "snowflake", "award", "shield", "star"]
        benefit_items = "".join(
            f'<div class="xmas-benefit reveal" data-delay="{i%3}"><span class="ic {_xmas_tone(i)}">{icon(benefit_icons[i % len(benefit_icons)])}</span>'
            f'<div><h3>{t}</h3><p>{d}</p></div></div>'
            for i, (t, d) in enumerate(svc["benefits"]))
        # Early-bird promo with a live countdown. It runs to November 1st,
        # then (at the owner's request) straight on to December 1st, and the
        # "Deal Ends ..." line follows whichever date it's counting to. From
        # the last deadline until XMAS_DEAL_SEASON_START (September 1st) the
        # whole section is hidden, then it returns for the new season. The
        # numbers are
        # seeded at build time so the first paint is already correct (the
        # daily Instagram sync rebuilds the site, keeping the seed within a
        # day); main.js then ticks them once a second in the visitor's own
        # timezone, from the same deadline list (data-deadlines), and swaps
        # the label itself if the page was built before a deadline passed.
        # role=timer + aria-live=off so screen readers don't announce every
        # tick.
        from datetime import datetime
        _now = datetime.now()
        _dl = next((d for d in (datetime(_now.year, m, day) for m, day in XMAS_DEAL_DEADLINES)
                    if d > _now), datetime(_now.year + 1, *XMAS_DEAL_DEADLINES[0]))
        _dl_label = f"Deal Ends {_dl.strftime('%B')} {_ordinal(_dl.day)}"
        _dl_attr = ",".join(f"{m}-{day}" for m, day in XMAS_DEAL_DEADLINES)
        _deal_on = (datetime(_now.year, *XMAS_DEAL_SEASON_START) <= _now
                    < datetime(_now.year, *XMAS_DEAL_DEADLINES[-1]))
        _season_attr = "{}-{}".format(*XMAS_DEAL_SEASON_START)
        _left = _dl - _now
        cd_d, cd_h = _left.days, _left.seconds // 3600
        cd_m, cd_s = (_left.seconds % 3600) // 60, _left.seconds % 60
        _warn_svg = ('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
                     'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
                     '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>'
                     '<path d="M12 9v4M12 17h.01"/></svg>')
        # Faint oversized snowflakes drifting in a section's background
        # corners; colors are set per copy via currentColor.
        def _flakes():
            f = C.xmas_flake_svg()
            return ('<div class="xmas-flakes" aria-hidden="true">'
                    f'<span style="left:3%;top:14%;width:92px;height:92px;color:var(--xmas-green)">{f}</span>'
                    f'<span style="right:4%;top:8%;width:64px;height:64px;color:var(--xmas-red)">{f}</span>'
                    f'<span style="left:9%;bottom:10%;width:52px;height:52px;color:var(--xmas-red)">{f}</span>'
                    f'<span style="right:8%;bottom:16%;width:80px;height:80px;color:var(--xmas-green)">{f}</span>'
                    "</div>")
        promo = f"""
  <section class="xmas-promo" data-xmas-deal data-deal-start="{_season_attr}"{"" if _deal_on else " hidden"}>
    {_xmas_garland_svg(cls=" xmas-garland-promo", wire=_XMAS_DARK_WIRE, uid="p", uid_m="pm")}
    {_flakes()}
    <div class="container">
      <span class="xmas-promo-pill">{icon('gift')} Early Bird Special</span>
      <h2 class="xmas-promo-head">50% OFF Early Bird Special + FREE Takedown &amp; Storage!!!</h2>
      <p class="xmas-promo-ends" data-cd-label>{_dl_label}</p>
      <div class="xmas-countdown" data-countdown data-deadlines="{_dl_attr}" role="timer" aria-live="off">
        <div class="cd-cell"><span class="cd-num" data-cd="d">{cd_d:02d}</span><span class="cd-label">Days</span></div>
        <div class="cd-cell"><span class="cd-num" data-cd="h">{cd_h:02d}</span><span class="cd-label">Hours</span></div>
        <div class="cd-cell"><span class="cd-num" data-cd="m">{cd_m:02d}</span><span class="cd-label">Minutes</span></div>
        <div class="cd-cell"><span class="cd-num" data-cd="s">{cd_s:02d}</span><span class="cd-label">Seconds</span></div>
      </div>
      <a class="btn btn-lg" href="{root}get-quote.html?svc={checkbox_slug}">Get Your Free Quote {icon('arrow')}</a>
      <p class="xmas-promo-limit">{_warn_svg} We Are Only Taking On 150 New Clients This Year</p>
    </div>
  </section>"""
        xmas_extra = f"""{promo}
  <div class="xmas-candy-stripe" aria-hidden="true"></div>
  <section class="xmas-highlight">
    <div class="container">
      <p class="pill" style="margin-inline:auto;width:fit-content;text-align:center">{icon('clock')} {svc['process_note']}</p>
      <div class="section-head center mt-3">
        <span class="eyebrow">How it works</span>
        <h2>The Barta Holiday Lighting Experience</h2>
      </div>
      <div class="xmas-steps">{step_items}</div>
    </div>
  </section>
  <div class="xmas-candy-stripe" aria-hidden="true"></div>
  <section class="bg-mist xmas-benefit-sec">
    {_flakes()}
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow">Why homeowners choose us</span>
        <h2>Built for Minnesota winters</h2>
      </div>
      <div class="xmas-benefits">{benefit_items}</div>
    </div>
  </section>
  <section>
    <div class="container">
      <div class="split">
        <div class="reveal">
          <span class="eyebrow">Why Barta</span>
          <h2 class="mt-1">Lights that follow your roofline</h2>
          <p>{svc['why_barta']}</p>
          <a class="btn mt-3" href="{root}get-quote.html?svc={checkbox_slug}">Get Your Quote {icon('arrow')}</a>
        </div>
        <div class="reveal">{C.photo("assets/img/xmas-red-green-brick-gables.jpg", XMAS_PHOTO_ALT["assets/img/xmas-red-green-brick-gables.jpg"], ratio="5/4", depth=depth)}</div>
      </div>
    </div>
  </section>"""

    # A photo mid-article breaks up the text-heavy section; only the xmas
    # page has spare curated photos to use this way.
    prose_photo = ""
    if is_xmas:
        prose_photo = ('<div style="margin:26px 0">'
                       + C.photo("assets/img/xmas-multicolor-tudor.jpg",
                                 XMAS_PHOTO_ALT["assets/img/xmas-multicolor-tudor.jpg"],
                                 ratio="3/2", depth=depth) + "</div>")

    # The generic "how often should I schedule this / membership plans bundle
    # it" FAQ is wrong for services that aren't routine recurring maintenance:
    # a one-time restoration project, or a contract-based commercial service.
    # Christmas lights gets a fully custom FAQ set (svc["faqs"]) instead.
    _frequency_faq_overrides = {
        "commercial-cleaning": (
            "How often should we schedule commercial cleaning?",
            "It depends on your property, foot traffic, and industry, many commercial clients schedule us on a recurring contract (weekly, monthly, or seasonally) rather than a fixed once- or twice-a-year visit. We'll recommend a schedule after seeing your property."),
    }
    if svc.get("faqs"):
        svc_faqs = svc["faqs"]
    else:
        freq_faq = _frequency_faq_overrides.get(svc["slug"], (
            f"How often should I schedule {svc['name'].lower()}?",
            f"For most Minnesota homes we recommend {svc['name'].lower()} once or twice per year, though it varies by your home and surroundings. Our membership plans bundle it on the ideal schedule at a member discount, so it's handled automatically."))
        svc_faqs = [
            (f"How much does {svc['name'].lower()} cost in {BIZ['city']}?",
             f"Every home is different, so we provide free, upfront, all-in quotes with no hidden fees. Pricing for {svc['name'].lower()} depends on the size and accessibility of your property. Request a quote and we'll get you a clear price."),
            freq_faq,
            ("Are you insured?",
             "Yes, Barta is fully insured."),
            ("Do you guarantee your work?",
             "Always. Every service is backed by our 100% Satisfaction Guarantee. If anything isn't right, call us and we'll re-clean it free."),
        ]
    # Two levels, not three: there is no standalone services index page to
    # point a middle "Services" crumb at, and a BreadcrumbList step must be a
    # real URL, an #anchor on the homepage would duplicate the Home step.
    breadcrumb = S.breadcrumb([
        ("Home", BIZ["domain"] + "/"),
        (svc["name"], BIZ["domain"] + "/services/" + svc["slug"] + ".html"),
    ])
    schema = BASE_SCHEMA + [S.service_schema(svc), S.faq_schema(svc_faqs), breadcrumb]

    kw2 = ", ".join(svc["kw2"])
    html = C.head(
        title=svc.get("seo_title") or f"{svc['name']} in {BIZ['city']}, MN | {BIZ['name']}",
        desc=svc.get("seo_desc") or f"Professional {svc['name'].lower()} in {BIZ['city']} & the western Twin Cities. {svc['short']} Insured & guaranteed. Get your free quote from Barta today.",
        slug=f"services/{svc['slug']}.html", depth=depth, schema=schema,
        uses_reviews_widget=True, og_image=svc.get("image"))
    html += C.nav(depth, xmas=is_xmas)

    hero_img = svc.get("image") or "assets/img/hero-home.jpg"
    hero_pos = svc.get("hero_pos", "30%")
    # Empty alt + aria-hidden wrapper: this photo functions as a background
    # layer behind the H1/lead text (same role the CSS background played
    # before), not standalone content, the adjacent heading already states
    # the service and location, so a screen reader shouldn't announce it twice.
    hero_picture = _hero_picture_html(root, hero_img, hero_pos)

    html += f"""
<main id="main"{' class="xmas-page"' if is_xmas else ""}>
  <section class="svc-hero{' xmas-hero' if is_xmas else ''}">
    <div class="svc-hero-media" aria-hidden="true">{hero_picture}</div>
    <div class="svc-hero-overlay" aria-hidden="true"></div>
    {_xmas_snow() if is_xmas else ""}
    <div class="container">
      {C.crumbs([("Home", root + "index.html"), (svc['name'], None)], light=True)}
      <h1>{svc.get('h1') or svc['name']}</h1>
      <p class="lead">{svc['hero_sub']}</p>
      <div class="hero-actions">
        <a class="btn btn-lg" href="{root}get-quote.html?svc={checkbox_slug}">Get Your Quote {icon('arrow')}</a>
      </div>
    </div>
  </section>
  {xmas_extra}

  {"" if is_xmas else f'''<section class="bg-mist" id="plans">
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow" style="justify-content:center">Membership Savings</span>
        <h2>Save money with every service</h2>
        <p>Join a recurring plan and save on every visit, the more often we come, the more you save.</p>
      </div>
      <div class="promo-grid">{C.promo_plan_cards(depth, svc=checkbox_slug)}</div>
    </div>
  </section>'''}

  <section class="bg-mist">
    <div class="container">
      <div class="section-head center">
        <span class="eyebrow" style="justify-content:center">See what your</span>
        <h2>Neighbors are saying</h2>
      </div>
      {C.google_reviews(depth, limit=12, words=SERVICE_REVIEW_WORDS.get(svc["slug"])) or C.reviews_block(REVIEWS_WIDGET, reviews_html, depth)}
    </div>
  </section>

  <section>
    <div class="container">
      <div class="svc-detail-grid">
        <div class="prose reveal">
          <h2 class="mt-0">{svc['name']} at {BIZ['name']}</h2>
          <p>{svc['intro']}</p>
          {prose_photo}
          {"" if is_xmas else f'''<h3>The benefits you'll notice</h3>
          <ul class="checklist">{benefits_html}</ul>'''}
          <h3>What's included</h3>
          <ul class="checklist">{includes_html}</ul>
        </div>
        {C.service_sidebar(f"services/{svc['slug']}.html", depth)}
      </div>
    </div>
  </section>

  {process_section}
  {_service_area_section(svc, depth)}

  <section>
    <div class="container">
      <div class="section-head center"><span class="eyebrow">Questions</span><h2>{svc['name']} FAQs</h2></div>
      {C.faq_block(svc_faqs)}
    </div>
  </section>

  {C.cta_band(depth, heading="Ready to light up the holidays?" if is_xmas else "Ready for spotless results?",
              text=("Get your free, no-obligation Christmas light installation quote today and see why homeowners across the western Twin Cities trust Barta." if is_xmas else
                    svc.get("cta_text") or f"Get your free, no-obligation {svc['name'].lower()} quote today and see why homeowners across the western Twin Cities trust Barta."),
              **({"image": CTA_PINNED_PHOTOS["christmas"]["image"],
                   "image_pos": _pinned_cta_pos("christmas")} if is_xmas else {}))}
</main>
{C.xmas_quote_modal(depth) if is_xmas else ""}
"""
    html += C.page_end(depth, xmas=is_xmas)
    write(f"services/{svc['slug']}.html", html, slug=f"services/{svc['slug']}.html", priority="0.9")

# ===========================================================================
# Generic interior page scaffold
# ===========================================================================
def interior_head(title, desc, slug, eyebrow, h1, lead, depth=0, schema=None,
                  crumb_label=None, primary_kw="", cta_form=False, svc_default=None, noindex=False, h1_class="",
                  phero_class="", hero_extra="", og_image=None, hero_photo=None):
    schema = list(schema or BASE_SCHEMA)
    schema.append(S.breadcrumb([
        ("Home", BIZ["domain"] + "/"),
        (crumb_label or h1, BIZ["domain"] + "/" + slug),
    ]))
    html = C.head(title=title, desc=desc, slug=slug, depth=depth, schema=schema,
                  primary_kw=primary_kw, noindex=noindex, og_image=og_image)
    html += C.nav(depth)
    crumbs = C.crumbs([("Home", C.rel(depth) + "index.html"), (crumb_label or h1, None)])
    # An empty lead would still emit <p class="lead"></p> and its margin, so
    # a page that wants a bare headline can pass lead="" and get one.
    lead_html = f'<p class="lead">{lead}</p>' if lead else ""
    if cta_form:
        body = f"""
  <section class="phero {phero_class}">
    <div class="container">
      {crumbs}
      <div class="hero-grid">
        <div>
          <span class="eyebrow">{eyebrow}</span>
          <h1 class="mt-1 {h1_class}">{h1}</h1>
          {lead_html}
          <div class="phero-actions">
            <a class="btn btn-lg" href="#quote-form">Get a Free Quote {icon('arrow')}</a>
            <a class="btn btn-lg btn-ghost" href="tel:{BIZ['phone_href']}">{icon('phone')} {BIZ['phone_display']}</a>
          </div>
        </div>
        <div>{C.lead_form(depth, svc_default=svc_default, compact=True)}</div>
      </div>
    </div>
  </section>"""
    elif hero_photo:
        # A photo beside the headline (beneath it on phones), from the
        # October 2026 shoot. Loaded eagerly: on desktop it's above the fold.
        body = f"""
  <section class="phero phero-with-photo {phero_class}">
    <div class="container">
      {crumbs}
      <div class="hero-grid">
        <div>
          <span class="eyebrow">{eyebrow}</span>
          <h1 class="mt-1 {h1_class}">{h1}</h1>
          {lead_html}
          {hero_extra}
        </div>
        <div class="phero-photo">{C.photo(hero_photo, IMAGE_ALT.get(hero_photo, ""), ratio="5/4", depth=depth,
                                           sizes="(max-width: 960px) calc(100vw - 40px), 44vw", eager=True)}</div>
      </div>
    </div>
  </section>"""
    else:
        body = f"""
  <section class="phero {phero_class}">
    <div class="container">
      {crumbs}
      <div style="max-width:760px">
        <span class="eyebrow">{eyebrow}</span>
        <h1 class="mt-1 {h1_class}">{h1}</h1>
        {lead_html}
        {hero_extra}
      </div>
    </div>
  </section>"""
    return html, body

# ===========================================================================
# RESIDENTIAL
# ===========================================================================
# The standalone Residential Services index page was removed at the owner's
# request: it duplicated the homepage's own service grid, sat outside the main
# nav (reachable only via a breadcrumb), and carried the site's last gradient
# placeholder where a real photo should have been. Links that pointed at it now
# go to the homepage's #services section.

# ===========================================================================
# GALLERY
# ===========================================================================
# From the October 2026 professional shoot (owner's request to prioritize
# it): a technician with a water-fed pole beside a cedar home in fall color.
# Landscape and 2576px wide, so it fills the full-width banner, and the
# technician stands on the right, clear of the heading on the left.
GALLERY_HERO = "assets/img/fall-water-fed-pole-wide.jpg"
# The CTA band at the foot of the page normally uses GALLERY_HERO too, so
# the Gallery gives it a different backdrop, no photo twice on one page.
GALLERY_CTA_IMAGE = CTA_PINNED_PHOTOS["gallery"]["image"]

def _pinned_cta_pos(name):
    """Background position for a pinned CTA photo: "y%", or "x% y%" when a
    focal_x is set for the phone-width band."""
    p = CTA_PINNED_PHOTOS[name]
    return f"{p['focal_x']}% {p['focal_y']}%" if "focal_x" in p else f"{p['focal_y']}%"

def build_gallery():
    depth = 0
    # Full-bleed photo header in the homepage's style rather than the standard
    # interior text hero. Uses the widest real photo on the site (2048px, the
    # crew actually working) so the full-width banner is a genuine downscale
    # rather than an upscaled portrait phone shot.
    schema = list(BASE_SCHEMA)
    schema.append(S.breadcrumb([
        ("Home", BIZ["domain"] + "/"),
        ("Gallery", BIZ["domain"] + "/gallery.html"),
    ]))
    html = C.head(
        title=seo_title("Photo Gallery, Real Job Photos"),
        desc="Real photos from real jobs, window cleaning, gutter cleaning, holiday lighting and more across Delano and the western Twin Cities. No stock photos.",
        slug="gallery.html", depth=depth, schema=schema, og_image=GALLERY_HERO)
    html += C.nav(depth)

    # Every real photo on the site, not just a curated handful, the more
    # of the actual work visitors can see, the better. Anything already shown
    # elsewhere on this page (the hero, the CTA backdrop) is held back.
    #
    # Dedup is by image content, not filename. Matching names only catches the
    # same file arriving twice; it misses the same photograph stored under two
    # different names, which is what actually happens here, several Instagram
    # posts are the identical shots already curated as site images, at a
    # different resolution. Those slipped through and appeared twice.
    already_shown = {GALLERY_HERO, GALLERY_CTA_IMAGE}
    work_photos, seen = [], set(already_shown)
    seen_hashes = [h for h in (C.photo_hash(s) for s in already_shown) if h is not None]
    def _add(src, alt):
        if src in seen or C.is_duplicate_photo(src, seen_hashes):
            return
        seen.add(src)
        h = C.photo_hash(src)
        if h is not None:
            seen_hashes.append(h)
        work_photos.append((src, alt))
    for src, alt in IMAGE_ALT.items():
        _add(src, alt)
    _add("assets/img/service-van.jpg", "A fully branded Barta Window Washing service van")
    root = C.rel(depth)
    def _work_figure(src, alt):
        img_html = C.picture(root, src, alt, extra_attrs='loading="lazy" decoding="async"', sizes="(max-width: 760px) 50vw, 33vw")
        return f'<figure class="reveal">{img_html}</figure>'
    figures = [_work_figure(src, alt) for src, alt in work_photos]

    # The before/after pairs stay in the collage rather than sitting in their
    # own section, but as draggable comparison sliders instead of two flat
    # photos side by side, one tile you scrub through, not a before you have
    # to mentally pair with an after. sizes matches the collage's real column
    # width (3 columns, 2 under 760px).
    ba_tiles = [
        f'<figure class="gallery-ba reveal">'
        f'{C.ba_slider(depth=depth, name=n, sizes="(max-width: 760px) 50vw, 33vw")}</figure>'
        for n in ("ba1", "ba3")
        if os.path.exists(os.path.join(ROOT, f"assets/img/ba-{C.BA_REAL_PHOTOS[n]}-before.jpg"))
    ]
    # Spread them through the collage instead of clumping them together.
    step = max(1, len(figures) // (len(ba_tiles) + 1)) if ba_tiles else 0
    for i, tile in enumerate(ba_tiles):
        figures.insert(min(len(figures), step * (i + 1) + i), tile)

    work_html = "".join(figures)
    work_html += C.gallery_instagram_figures(depth, seen_hashes=seen_hashes)

    # Desktop keeps the pole and the windows it reaches; phones re-aim at the
    # technician, who stands at about 72% across.
    hero_picture = _hero_picture_html(root, GALLERY_HERO, hero_pos="50% 40%", img_class="hero-bg-img",
                                       hero_m={"pos": "72% 50%"},
                                       alt=IMAGE_ALT.get(GALLERY_HERO, "Barta Window Washing technicians cleaning windows"))
    # One collage, before/after shots included inline with everything else , 
    # they used to sit above in their own "Before & after" section of drag
    # sliders, which split the page into two separate galleries.
    html += f"""<main id="main">
  <section class="hero hero-photo-full">
    {hero_picture}
    <div class="hero-overlay"></div>
    <div class="container">
      <div class="hero-content reveal in">
        {C.crumbs([("Home", root + "index.html"), ("Gallery", None)], light=True)}
        {C.google_badge(depth, text=f"{BIZ['review_count']} 5-star Google reviews", bare=True)}
        <h1 class="mt-1">See the work for <em>yourself.</em></h1>
        <p class="lead">Real photos from real jobs around {BIZ['city']} and the western Twin Cities, no stock photos.</p>
      </div>
    </div>
  </section>
  <section><div class="container">
    <div class="gallery">{work_html}</div>
  </div></section>"""
    html += f"""
  {C.cta_band(depth, image=GALLERY_CTA_IMAGE, image_pos=_pinned_cta_pos("gallery"))}
</main>"""
    html += C.page_end(depth)
    write("gallery.html", html, slug="gallery.html", priority="0.6")

# ===========================================================================
# ABOUT
# ===========================================================================
def _team_cards():
    """The owners together in one photo, with each name under their side of
    the picture. (It replaced two separate portraits at the owners' request.)
    About page only: the homepage dropped its copy once the Best of Delano
    award graphic, which shows the same two of them, went up there.

    No role line: the owners don't want "Co-Owner" printed under their names.
    It stays in the alt text, which is accurate and never displayed, so a
    screen reader still gets who these people are.

    The page title IS the team heading on About, so the names sit at h2.
    Not lazy-loaded: it's the first thing under the title, in view on load."""
    names = "".join(f"<h2>{n}</h2>" for n in TEAM_PHOTO_NAMES)
    photo = C.picture("", TEAM_PHOTO, IMAGE_ALT[TEAM_PHOTO],
                      extra_attrs='decoding="async"',
                      sizes="(max-width: 940px) 92vw, 880px")
    return f"""<div class="team-duo reveal">
        <div class="team-duo-photo">{photo}</div>
        <div class="team-duo-names">{names}</div>
      </div>"""

def build_about():
    """About page laid out as Our Story -> The Barta Experience -> The Team.
    Every claim here is one already confirmed by the owner and used elsewhere
    on the site (founding year, the brothers' split of duties, the recurring
    plan discounts, the re-clean guarantee, insured status). Nothing about
    the founding motivation or company history is invented, see
    docs/OWNER-VERIFICATION.md."""
    depth = 0
    team_cards = _team_cards()

    experience = [
        ("Recurring plans that actually save money",
         f"Book on a repeating schedule and every visit is discounted, ${PROMO_PLANS[0][2]} off biannual, "
         f"${PROMO_PLANS[1][2]} off quarterly, ${PROMO_PLANS[2][2]} off monthly. Quarterly and monthly "
         "members get unlimited touch-ups on top of it."),
        ("A guarantee without the fine print",
         "Every service is backed by our 100% Satisfaction Guarantee. If any part of a job isn't right, "
         "call us and we come back and re-clean it free. No forms, no argument."),
        # "to the standard Alex and Jacob set" removed, "set the standard"
        # already opens Our Story and Alex's bio uses it too.
        ("Owner-run, and fully insured",
         "You're dealing with the two people whose name is on the van, not a call center, and every "
         "job is covered by full insurance, on a crew Alex and Jacob trained themselves."),
    ]
    # Prose bullets with a bold lead-in, not icon rows, the label carries the
    # point and the sentence explains it, which reads better at this length
    # than a checklist does.
    exp_html = "".join(f"<li><span><strong>{t}:</strong> {d}</span></li>" for t, d in experience)

    html, body = interior_head(
        title=seo_title("About Us, Family-Owned in Delano, MN"),
        desc="Two brothers started Barta Window Washing in Delano, MN to raise the standard of home service, old-school customer care with a modern edge.",
        slug="about.html", eyebrow="About Us", og_image="assets/img/hero-home.jpg",
        # The page title IS the team heading now, there's no separate
        # headline above it and no lead. The founding line that used to sit
        # here is covered by "How BWW started" below.
        h1="The brothers behind the brand",
        lead="Old-school service. Modern standards.",
        depth=depth, crumb_label="About", primary_kw="about Barta Window Washing Delano MN",
        h1_class="h1-tight", phero_class="phero-tight")

    html += f"""<main id="main">{body}
  <section class="section-tight" id="team" style="padding-top:8px"><div class="container">
    <div>{team_cards}</div>
  </div></section>

  <section class="section-tight"><div class="container">
    <div class="section-head center"><h2>How BWW started</h2></div>
    <div class="split mt-3">
      <div class="reveal">
        <p>{BIZ['name']} began in {BIZ['founded']} as a summer job between two brothers, Alex and
          Jacob. It didn’t stay a summer job for long.</p>
        <p class="mt-2">Alex and Jacob saw an industry where the standard had fallen so low that
          simply answering the phone, arriving on time, and doing what was promised was often enough
          to exceed expectations. Homeowners had grown accustomed to poor communication, unreliable
          service, and being let down.</p>
        <p class="mt-2">But Alex and Jacob didn’t want to stand out simply because expectations were
          low. They wanted to raise them.</p>
        <p class="mt-2">That became the goal behind {BIZ['name']}: not just to exceed expectations, but
          to set a new standard for the home service industry.</p>
        <p class="mt-2">For Alex and Jacob, that means bringing back old-school customer service, the
          kind where every call is answered, appointments are kept, homes are treated with respect, and
          every detail is handled correctly. From the first call to the final walkthrough, their goal
          is to make every customer feel genuinely taken care of.</p>
        <p class="mt-2">They also believe great service should feel premium, and the experience
          surrounding it should feel modern. That means clean equipment, professional communication,
          simple processes, and careful attention to every detail.</p>
        <p class="mt-2">{BIZ['name']} isn’t here just to clean windows. The company is here to raise
          expectations for what hiring a home service provider should feel like.</p>
      </div>
      <div class="reveal">{C.photo("assets/img/fall-van-logo.jpg", IMAGE_ALT["assets/img/fall-van-logo.jpg"], ratio="5/4", depth=depth)}</div>
    </div>
  </div></section>

  <section class="bg-mist"><div class="container">
    <div class="prose reveal" style="margin-inline:auto">
      <h2 class="mt-0">The Barta Experience</h2>
      <p>Barta goes beyond just getting your windows clean. We'd rather earn a customer for years
        than a job for a day, and that shapes how every visit runs. Here's what it comes down to:</p>
      <ul>{exp_html}</ul>
      <p>The promise is simple: the job done right, your home left exactly as we found it, and nobody
        to chase afterwards. Call us and you'll get one of the owners, not a queue.</p>
    </div>
  </div></section>
  {C.cta_band(depth)}
</main>"""
    html += C.page_end(depth)
    write("about.html", html, slug="about.html", priority="0.7")

# ===========================================================================
# REVIEWS
# ===========================================================================
def build_reviews():
    depth = 0
    cards = "".join(C.review_card(*r, delay=i % 3) for i, r in enumerate(REVIEWS))
    # This page was the only indexable one without a BreadcrumbList.
    # Deliberately no AggregateRating/Review markup here: Google disallows
    # self-serving review markup, ratings a business publishes about itself
    # on its own site, so it earns no stars and risks a manual action.
    schema = BASE_SCHEMA + [S.breadcrumb([
        ("Home", BIZ["domain"] + "/"),
        ("Reviews", BIZ["domain"] + "/reviews.html"),
    ])]
    html = C.head(
        title=seo_title(f"Reviews, {BIZ['rating']}★ from {BIZ['review_count']} Customers"),
        desc=f"Read {BIZ['review_count']} five-star reviews for Barta Window Washing. See why Delano-area homeowners rate us 5.0★ for window cleaning, gutters, holiday lighting & more.",
        slug="reviews.html", depth=depth, schema=schema, uses_reviews_widget=True,
        og_image="assets/img/hero-home.jpg")
    html += C.nav(depth)
    # The site's own list of every Google review (synced every two hours);
    # the Trustindex widget only while no reviews are saved yet.
    own = C.google_reviews_page_list(depth)
    reviews_content = own or C.reviews_block(REVIEWS_WIDGET_PAGE, cards, depth, primary=True)
    heading = (f"""<div class="section-head center"><span class="eyebrow" style="justify-content:center">Google reviews</span>
      <h1>What our customers say</h1></div>""" if own else
               f'<h1 class="sr-only">{BIZ["rating"]}★ rated by {BIZ["review_count"]} neighbors, {BIZ["name"]} Reviews</h1>')
    html += f"""<main id="main">
  {heading if not own else ""}
  <section class="section-tight" style="padding-top:calc(var(--nav-h) + var(--ribbon-h, 0px) + 40px)"><div class="container">{heading if own else ""}{reviews_content}</div></section>
</main>"""
    html += C.page_end(depth)
    write("reviews.html", html, slug="reviews.html", priority="0.7")


# ===========================================================================
# FAQS
# ===========================================================================
def build_faqs():
    depth = 0
    schema = BASE_SCHEMA + [S.faq_schema(FAQS)]
    html, body = interior_head(
        title=seo_title("Frequently Asked Questions"),
        desc="Answers about pricing, scheduling, insurance, our satisfaction guarantee, eco-safe methods, and maintenance plans at Barta Window Washing in Delano, MN.",
        slug="faqs.html", eyebrow="FAQs", schema=schema, og_image="assets/img/fall-water-fed-pole-smiling.jpg",
        hero_photo="assets/img/fall-water-fed-pole-smiling.jpg",
        h1="Frequently asked questions",
        lead="Everything you need to know before booking. Don't see your question? Call us, we're happy to help.",
        depth=depth, crumb_label="FAQs", primary_kw="window cleaning FAQ Delano MN")
    html += f"""<main id="main">{body}
  <section><div class="container">{C.faq_block(FAQS)}</div></section>
  {C.cta_band(depth, heading="Still have questions?", text="Our friendly team is a quick call away, and ready to give you a free, no-obligation quote.")}
</main>"""
    html += C.page_end(depth)
    write("faqs.html", html, slug="faqs.html", priority="0.7")

# ===========================================================================
# SERVICE AREAS (hub)
# ===========================================================================
def county_areas_block(depth):
    """The service-area widget, identical on the homepage and the hub: a map
    beside a county → cities accordion. Opening a county lists the towns we
    serve there and (main.js) swaps the map to that county's outline;
    closing it returns the map to the whole service area. Cities with a page
    of their own link to it, but every city name is set the same way either
    way, so the list reads as one column of towns rather than two classes of
    them."""
    root = C.rel(depth)

    live_city = {c["slug"]: c for c in LIVE_CITY_PAGES}

    def city_item(a):
        # A town's window-cleaning page (build/city_pages.py) takes the link
        # over its older areas/ page once it is live.
        if a["slug"] in live_city:
            return f'<li><a href="{root}{city_page_path(live_city[a["slug"]])}">{a["city"]}</a></li>'
        if a["slug"] in PRIMARY_SLUGS:
            return f'<li><a href="{area_href(a["slug"], root)}">{a["city"]}</a></li>'
        return f"<li>{a['city']}</li>"

    def county_row(c):
        cities = [a for a in AREAS if a["county"] == c["name"]]
        # Home base first, then the cities with their own page, then the rest, A–Z.
        cities.sort(key=lambda a: (a["slug"] != "delano",
                                   a["slug"] not in PRIMARY_SLUGS and a["slug"] not in live_city, a["city"]))
        # name= makes the group exclusive in the browser itself (Chrome 120+,
        # Safari 17.2+, Firefox 130+), so only one county opens even with no
        # JavaScript; main.js still handles older browsers. None starts open:
        # the map is showing the whole service area, which is the more useful
        # first answer.
        return f"""<details class="county" name="county" data-map-query="{c['query']}">
        <summary><span class="county-name">{c['name']}</span><span class="chev">{icon('chevron')}</span></summary>
        <ul class="county-cities">{"".join(city_item(a) for a in cities)}</ul>
      </details>"""

    counties_html = "".join(county_row(c) for c in COUNTIES)
    state = BIZ.get("state_name") or "Minnesota"
    return f"""<div class="areas-map-grid">
      {C.county_map_embed(SERVICE_AREA_VIEW, cls="reveal")}
      <div class="reveal county-panel">
        <h2 class="county-state">{state}</h2>
        <p class="county-radius">Serving the west metro and surrounding areas.</p>
        <div class="county-list" data-county-list>{counties_html}</div>
        <p class="county-more">We serve many more towns nearby. Don&rsquo;t see yours?
          <a href="tel:{BIZ['phone_href']}">Just ask</a>.</p>
      </div>
    </div>"""


def build_service_areas():
    """The hub: the shared county block, plus the ZIP list and the CTA band."""
    depth = 0

    html, body = interior_head(
        title=seo_title("Service Areas, Western Twin Cities, MN"),
        desc="Barta Window Washing proudly serves Delano, Buffalo, Medina, Mound, Plymouth, St. Michael & more across the western Twin Cities metro. Find your city.",
        slug="service-areas.html", eyebrow="Service Areas", og_image="assets/img/fall-water-fed-pole-cedar-home.jpg",
        hero_photo="assets/img/fall-water-fed-pole-cedar-home.jpg",
        h1="Proudly serving the western Twin Cities",
        lead="Based in Delano and serving homeowners and businesses across the western Twin Cities metro. Find your community below.",
        depth=depth, crumb_label="Service Areas", primary_kw="window cleaning service areas Twin Cities MN")
    zip_html = "".join(f'<span class="pill" style="background:var(--mist-2);border:0">{z}</span>' for z in ZIP_CODES)
    html += f"""<main id="main">{body}
  <section><div class="container">
    {county_areas_block(depth)}
  </div></section>
  <section class="bg-mist"><div class="container">
    <div class="section-head center">
      <span class="eyebrow" style="justify-content:center">Coverage</span>
      <h2>ZIP codes we service</h2>
    </div>
    <div class="zip-scroll" style="max-width:820px;margin-inline:auto">{zip_html}</div>
  </div></section>
  {C.cta_band(depth)}
</main>"""
    html += C.page_end(depth)
    write("service-areas.html", html, slug="service-areas.html", priority="0.8")

# ===========================================================================
# AREA PAGES
# ===========================================================================
def _area_region_note(a):
    """One genuinely differentiating sentence per area, derived only from
    the real neighborhood data already in AREAS, not invented per-city
    copy. Groups cities into a couple of real, verifiable local patterns
    (lake shoreline vs. river town) instead of a single generic sentence
    with the city name swapped in."""
    nbhd_text = " ".join(a["neighborhoods"]).lower()
    if "lake minnetonka" in nbhd_text or "lake" in a["city"].lower():
        return ("Many homes here sit on or near the water, where lake spray, humidity, and heavier tree "
                "cover mean more pollen, grime, and water spotting on the glass, and more frequent window "
                "cleaning to keep the lake view clear.")
    if "crow river" in nbhd_text:
        return ("As a river-adjacent community, homes here see extra humidity and tree debris near the "
                "water, which leaves glass spotted and gutters filling faster than in drier parts of town.")
    return ("Like most homes across the western metro, exteriors here deal with Minnesota's full range of "
            "seasons, spring pollen, summer dust, and winter road spray, which is why most homeowners "
            "pair window cleaning with a seasonal gutter or screen cleaning.")

def build_area(a):
    depth = 1
    nbhds = ", ".join(a["neighborhoods"])
    svc_cards = "".join(
        f"""<a class="card svc-card reveal" data-delay="{i%4}" href="../services/{s['slug']}.html">
        <span class="ic">{icon(s['icon'])}</span><h3>{s['name']}</h3><p>{s['short']}</p>
        <span class="more">Learn more {icon('arrow')}</span></a>""" for i, s in enumerate(SERVICES[:6]))
    reviews_html = "".join(C.review_card(*r, delay=i % 3) for i, r in enumerate(REVIEWS[:3]))
    nearby = [o for o in AREAS if o["slug"] != a["slug"] and o["tier"] == a["tier"]][:6]
    nearby_html = "".join(
        f'<a class="pill" href="{area_href(o["slug"], "../") if o["slug"] in REPLACED_AREAS else o["slug"] + ".html"}">{o["city"]}, MN</a>'
        for o in nearby)
    area_faqs = [
        (f"Do you serve all of {a['city']}, MN?",
         f"Yes, we serve the entire {a['city']} area, including {nbhds}. Whether you're in town or just outside it, we'd love to give you a free quote."),
        (f"How quickly can you get to my home in {a['city']}?",
         f"As a local company, we're often in the {a['city']} area each week and can usually schedule within a few days. Call or request a quote to check current availability."),
        ("Are you insured to work in my city?",
         "Absolutely. Barta is fully insured to work throughout the western Twin Cities metro, including " + a["city"] + "."),
    ]
    schema = BASE_SCHEMA + [S.faq_schema(area_faqs), S.breadcrumb([
        ("Home", BIZ["domain"] + "/"), ("Service Areas", BIZ["domain"] + "/service-areas.html"),
        (a["city"], BIZ["domain"] + "/areas/" + a["slug"] + ".html")])]
    homebase = ", our home base" if a["note"] == "our home base" else ""
    html = C.head(
        title=seo_title(f"Exterior Cleaning in {a['city']}, MN"),
        # Neighborhood names are already visible on the page itself (hero +
        # FAQ), repeating the full list here was pushing every one of the
        # 36 area-page descriptions past 175-200+ characters, well beyond
        # what Google renders before truncating in search results.
        desc=f"Window cleaning, gutter cleaning, screen cleaning & more in {a['city']}, MN. Local & insured. Get your free quote from Barta.",
        slug=f"areas/{a['slug']}.html", depth=depth, schema=schema,
        primary_kw=f"exterior cleaning services {a['city']} MN")
    html += C.nav(depth)
    html += f"""<main id="main">
  <section class="phero"><div class="container">
    {C.crumbs([("Home", "../index.html"), ("Service Areas", "../service-areas.html"), (a['city'], None)])}
    <div class="hero-grid">
      <div>
        <span class="eyebrow">Serving {a['city']}, MN{homebase}</span>
        <h1 class="mt-1">Premium exterior cleaning in {a['city']}</h1>
        <p class="lead">Spotless windows, clear gutters, and a fresh-washed exterior for {a['city']} homes and businesses, from a local, family-owned team that treats your property like its own.</p>
        <div class="phero-actions">
          <a class="btn btn-lg" href="#quote-form">Get a Free {a['city']} Quote {icon('arrow')}</a>
          <a class="btn btn-lg btn-ghost" href="tel:{BIZ['phone_href']}">{icon('phone')} {BIZ['phone_display']}</a>
        </div>
      </div>
      <div>{C.lead_form(depth, heading=f"Free Quote in {a['city']}", compact=True)}</div>
    </div>
  </div></section>
  <section><div class="container"><div class="prose reveal" style="max-width:820px;margin-inline:auto;text-align:center">
    <span class="eyebrow" style="justify-content:center">Local experts</span>
    <h2 class="mt-1">Your trusted exterior cleaners in {a['city']}</h2>
    <p>Barta proudly serves homeowners and businesses throughout {a['city']} and the surrounding neighborhoods, including {nbhds}. {_area_region_note(a)}</p>
    <p>As a local, family-owned company, we're nearby, responsive, and personally invested in our reputation across {a['city']}. Every job is backed by full insurance and our 100% satisfaction guarantee.</p>
  </div></div></section>
  <section class="bg-mist"><div class="container">
    <div class="section-head center"><span class="eyebrow">In {a['city']}</span><h2>Services we offer locally</h2></div>
    <div class="grid cols-3">{svc_cards}</div>
    <div class="center mt-4"><a class="btn btn-ghost" href="../index.html#services">View all services {icon('arrow')}</a></div>
  </div></section>
  <section><div class="container">
    <div class="section-head center"><span class="eyebrow">{a['city']} reviews</span><h2>What your neighbors say</h2></div>
    {C.reviews_block(None, reviews_html, depth)}
  </div></section>
  <section class="bg-mist"><div class="container">
    <div class="section-head center"><span class="eyebrow">Nearby</span><h2>Also serving communities near {a['city']}</h2></div>
    <div class="pills" style="justify-content:center">{nearby_html}</div>
    <div class="center mt-3"><a class="btn btn-ghost" href="../service-areas.html">See all service areas {icon('arrow')}</a></div>
  </div></section>
  <section><div class="container">
    <div class="section-head center"><span class="eyebrow">Questions</span><h2>{a['city']} service FAQs</h2></div>
    {C.faq_block(area_faqs)}
  </div></section>
  {C.cta_band(depth, heading=f"Ready for a spotless home in {a['city']}?", text=f"Get your free, no-obligation quote today and see why {a['city']} trusts Barta Window Washing.")}
</main>"""
    html += C.page_end(depth)
    write(f"areas/{a['slug']}.html", html, slug=f"areas/{a['slug']}.html", priority="0.7")

# ===========================================================================
# FINANCING
# ===========================================================================
def build_financing():
    depth = 0
    opts = [("money", "Pay over time", "Spread larger projects, like whole-home window cleaning or gutter cleaning, into easy monthly payments."),
            ("tag", "Membership budgeting", "Our maintenance plans turn big seasonal bills into a small, predictable monthly amount."),
            ("check-circle", "Simple application", "Quick, no-obligation approval decisions so you can move forward with confidence."),
            ("shield", "No surprises", "Clear terms, transparent pricing, and no hidden fees, ever.")]
    opt_html = "".join(f'<div class="feature reveal" data-delay="{i%2}"><span class="ic">{icon(ic)}</span><div><h3>{t}</h3><p>{d}</p></div></div>'
                       for i, (ic, t, d) in enumerate(opts))
    html, body = interior_head(
        title=seo_title("Financing &amp; Flexible Payment Options"),
        desc="Flexible payment options make exterior cleaning easy to budget. Spread larger projects into monthly payments or join a recurring maintenance plan.",
        slug="financing.html", eyebrow="Financing", og_image="assets/img/fall-towel-checking-glass.jpg",
        hero_photo="assets/img/fall-towel-checking-glass.jpg",
        h1="Premium care that fits your budget",
        lead="A clean, well-maintained home shouldn't have to wait. We offer flexible payment options and budget-friendly maintenance plans so you can get the service you want, on terms that work for you.",
        depth=depth, crumb_label="Financing", primary_kw="exterior cleaning financing Delano MN")
    html += f"""<main id="main">{body}
  <section><div class="container">
    <div class="section-head center"><span class="eyebrow">Your options</span><h2>Flexible ways to pay</h2></div>
    <div class="grid cols-2" style="max-width:820px;margin-inline:auto">{opt_html}</div>
    <p class="center mt-4" style="color:var(--slate-500);max-width:640px;margin-inline:auto">Financing availability and terms are confirmed at the time of quote. Ask your Barta estimator which option is the best fit for your project.</p>
  </div></section>
  {C.cta_band(depth, heading="Let's find the right plan for you", text="Request a free quote and we'll walk you through payment and membership options with zero pressure.")}
</main>"""
    html += C.page_end(depth)
    write("financing.html", html, slug="financing.html", priority="0.4")

def build_get_quote():
    """get-quote.html, a bare, distraction-free full-screen quote wizard.
    No site nav, no footer, no sidebar content, just one step at a time,
    each filling the screen, with a slim progress bar as the only chrome."""
    depth = 0
    root = C.rel(depth)
    schema = BASE_SCHEMA + [S.breadcrumb([
        ("Home", BIZ["domain"] + "/"),
        ("Get a Quote", BIZ["domain"] + "/get-quote.html"),
    ])]
    html = C.head(
        title=seo_title("Get Your Free Quote, Delano, MN"),
        desc="Tell us about your home and the services you need, and Barta Window Washing will get back to you with clear, upfront, no-obligation pricing.",
        slug="get-quote.html", depth=depth, schema=schema,
        primary_kw="free exterior cleaning quote Delano MN")
    # The logo (owner's request) is the one piece of site chrome here: it
    # tells a visitor arriving straight from an ad or a referral link whose
    # form this is, and links home. Absolutely placed above the centred
    # wizard so the steps keep their position.
    logo = C._brand_logo(root, "(max-width: 640px) 111px, 133px", 133, 36)
    html += f"""<main id="main" class="quote-flow">
  <a class="quote-flow-logo" href="{root}index.html" aria-label="{BIZ['name']} home">{logo}</a>
  <div class="quote-flow-inner">{C.quote_wizard(depth)}</div>
</main>
<script src="{root}assets/js/main.min.js?v={C.ASSET_VER}" defer></script>
</body>
</html>"""
    # Also served at /r/CODE (a referred friend's short link) through the
    # rewrite in build_redirects(), where relative URLs would resolve under
    # /r/ and the page would arrive with no stylesheet and no script — the
    # same reason referred.html gets this treatment.
    write("get-quote.html", _root_absolute(html), slug="get-quote.html", priority="0.9")

# ===========================================================================
# CUSTOMER REFERRAL PROGRAM (docs/REFERRAL-PROGRAM.md)
# ===========================================================================
def build_referral():
    """referral.html (served at /referral too): the program page customers
    get texted, plus the referrer's private dashboard when opened with
    ?t=TOKEN. Reached from a footer link only and kept out of search, per
    the owner: it is for customers they hand the link to."""
    depth = 0
    schema = BASE_SCHEMA + [S.breadcrumb([
        ("Home", BIZ["domain"] + "/"),
        ("Referral Program", BIZ["domain"] + "/referral.html"),
    ])]
    html = RP.referral_page(depth, seo_title=seo_title, schema=schema)
    write("referral.html", html, slug="referral.html")

def _root_absolute(html):
    """referred.html is served at /r/CODE through a Netlify rewrite, where
    the site's relative URLs (assets/…, services/…) would resolve under /r/
    and the page would load without its stylesheet or script. Every local
    URL becomes root-absolute so the page works at both addresses; fragment
    links (#claim) are left alone so they stay on the short URL."""
    html = re.sub(r'((?:href|src|poster|action)=")(?!https?:|//|/|#|mailto:|tel:|sms:|data:|javascript:)', r'\1/', html)
    html = re.sub(r'(srcset=")([^"]*)"',
                  lambda m: m.group(1) + re.sub(r'(^|,\s*)(?!https?:|/)', r'\1/', m.group(2)) + '"', html)
    html = re.sub(r"url\('(?!https?:|/|data:)", "url('/", html)
    return html

def build_referred():
    """referred.html: a standalone landing page for a referred friend, with
    its own short claim form posting to /api/claim. No longer what /r/CODE
    serves — that now goes to the ordinary quote form (build_get_quote) so
    there is one form and one funnel — but the page and its endpoint are
    kept working, and swapping the /r/ rewrite back is a one-line change.
    Personal and thin, so kept out of search (noindex) and the sitemap."""
    depth = 0
    html = _root_absolute(RP.referred_page(depth, seo_title=seo_title, schema=BASE_SCHEMA))
    write("referred.html", html, slug="referred.html")

def build_referral_admin():
    """admin/referrals.html: the office dashboard. noindex, and robots.txt
    disallows /admin/; the real protection is the REFERRAL_ADMIN_KEY the
    API demands on every request."""
    html = RAP.referral_admin_page(1, seo_title=seo_title)
    write("admin/referrals.html", html, slug="admin/referrals.html")

def build_giveaway():
    """Holiday Lights Giveaway (docs/GIVEAWAY.md): the entry page (served at
    /giveaway and at every /g/CODE share link), the official rules (served at
    /giveaway/rules) and the office dashboard. Root-absolute URLs because
    the pages are served from rewritten paths; noindex because the campaign
    is temporary and reached from social posts, not search."""
    write("giveaway.html", _root_absolute(GP.giveaway_page(0, seo_title=seo_title, schema=BASE_SCHEMA)),
          slug="giveaway.html")
    write("giveaway-rules.html", _root_absolute(GP.giveaway_rules_page(0, seo_title=seo_title, schema=BASE_SCHEMA)),
          slug="giveaway-rules.html")
    write("admin/giveaway.html", GP.giveaway_admin_page(1, seo_title=seo_title), slug="admin/giveaway.html")

# ===========================================================================
# PRIVACY (minimal legal)
# ===========================================================================
def build_privacy():
    depth = 0
    html, body = interior_head(
        title=seo_title("Privacy Policy"),
        desc="Privacy policy for Barta Window Washing. Learn how we collect, use, and protect the information you share when requesting a quote or contacting us.",
        slug="privacy.html", eyebrow="Legal", h1="Privacy Policy",
        lead="Your trust matters to us. This policy explains what information we collect and how we use it.",
        depth=depth, crumb_label="Privacy", noindex=True)
    html += f"""<main id="main">{body}<section><div class="container"><div class="prose" style="margin-inline:auto">
    <p><em>Effective Date: October 2026</em></p>
    <h2>1. Introduction</h2>
    <p>{BIZ['legal_name']} ("{BIZ['short']}," "we," "us," or "our") is committed to protecting your privacy. This Privacy Policy explains how we collect, use, and safeguard your personal information when you contact us, request a quote, or use our services. By using our services, you agree to the terms of this Privacy Policy.</p>
    <h2>2. Information we collect</h2>
    <p>We collect only the information necessary to provide our services and communicate with you effectively. This may include:</p>
    <ul>
      <li>Full name</li>
      <li>Phone number, including consent to receive SMS/text messages</li>
      <li>Email address</li>
      <li>Service address or property location</li>
      <li>Service history and preferences</li>
    </ul>
    <p>We do not collect payment card numbers directly. Payments are processed through secure third-party payment processors.</p>
    <h2>3. How we collect information</h2>
    <p>We collect information you provide directly to us when you:</p>
    <ul>
      <li>Fill out a quote request or contact form on this website</li>
      <li>Call, text, or email us</li>
      <li>Schedule or confirm a service appointment</li>
      <li>Communicate with our team by phone or text</li>
    </ul>
    <h2>4. How we use your information</h2>
    <ul>
      <li>Schedule and perform services at your property</li>
      <li>Send appointment reminders, confirmations, and follow-ups by phone, email, or text</li>
      <li>Respond to your inquiries and provide customer support</li>
      <li>Send promotional offers or seasonal service reminders, only with your consent</li>
      <li>Improve our services and business operations</li>
    </ul>
    <p>We will never sell your personal information to third parties.</p>
    <h2>5. SMS / text messaging</h2>
    <p>By providing your phone number and opting in, you consent to receive text messages from {BIZ['name']} regarding appointment scheduling, service reminders, and updates. Message and data rates may apply, and message frequency varies. You may opt out at any time by replying STOP to any text message, or reply HELP for assistance. We do not share your phone number or SMS opt-in status with third parties for their own marketing purposes.</p>
    <h2 id="cookies">6. Cookies and third-party services</h2>
    <p>This website uses <strong>Google Analytics</strong> to understand how visitors find and use the site, for example, which pages are viewed and roughly where visitors come from. Google Analytics sets cookies in your browser for this purpose, and the information it collects is processed by Google under <a href="https://policies.google.com/privacy" rel="noopener" target="_blank">Google's privacy policy</a>.</p>
    <p>This website also uses the <strong>Meta Pixel</strong>, a tool provided by Meta (Facebook and Instagram). It tells us how many people visit the site or request a quote after seeing one of our ads, and it allows us to show our ads to people who have visited this site. To do that, it sends Meta technical information such as your IP address, browser details and the pages you view here, and it may set advertising cookies in your browser. Meta processes that information under <a href="https://www.facebook.com/privacy/policy/" rel="noopener" target="_blank">Meta's privacy policy</a>. You can control how your data is used for advertising in your Facebook or Instagram ad settings, and most browsers let you block or delete cookies entirely.</p>
    <p>Some other features of the site are also provided by third parties. When your browser loads those features, the providers receive technical information such as your IP address and browser details, and they may use cookies or similar technologies under their own privacy policies. These features include:</p>
    <ul>
      <li><strong>Trustindex</strong>, displays our Google reviews on this site</li>
      <li><strong>Google Maps</strong>, powers the embedded map of our location and service area</li>
      <li><strong>OpenStreetMap / Nominatim</strong>, powers the address suggestions on our quote form; the address text you type into that field is sent to Nominatim to look up matching addresses</li>
    </ul>
    <p>We encourage you to review those providers' privacy policies for details on how they handle your data. Links on this site to platforms such as Instagram, Facebook, TikTok, and Google likewise take you to services that operate under their own policies. If we add other analytics or cookie-based tools, we will update this section to describe what is used and the choices available to you.</p>
    <h2>7. Sharing of information</h2>
    <p>We do not sell, trade, or rent your personal information. We may share your information only in the following limited circumstances:</p>
    <ul>
      <li>With service providers who support our operations, such as scheduling or payment tools, under confidentiality obligations</li>
      <li>When required by law, regulation, or valid legal process</li>
      <li>To protect the rights, safety, or property of {BIZ['short']}, our customers, or others</li>
    </ul>
    <h2>8. Data retention</h2>
    <p>We retain your personal information for as long as necessary to provide services to you and to meet our legal and business obligations. You may request deletion of your data at any time by contacting us (see Section 11).</p>
    <h2>9. Data security</h2>
    <p>We use reasonable administrative, technical, and physical safeguards to protect your personal information from unauthorized access, use, or disclosure. However, no method of transmission over the internet or electronic storage is completely secure.</p>
    <h2>10. Your rights</h2>
    <p>Regardless of where you live, we're glad to help you access, correct, or delete the personal information we hold about you, or opt out of promotional communications, any time you ask. Minnesota residents may also have specific rights under Minnesota law, including the Minnesota Consumer Data Privacy Act, where applicable. To exercise any of these rights, contact us using the information in Section 11.</p>
    <h2>11. Contact us</h2>
    <p>If you have questions about this Privacy Policy or wish to exercise your rights, please contact us:</p>
    <p>{BIZ['legal_name']}<br>Email: <a href="mailto:{BIZ['email']}">{BIZ['email']}</a><br>Phone: {BIZ['phone_display']}<br>Address: {BIZ['street']}, {BIZ['city']}, {BIZ['state']} {BIZ['zip']}</p>
    <h2>12. Updates to this policy</h2>
    <p>We may update this Privacy Policy from time to time. Any changes will be posted on this page with a revised effective date. Continued use of our services after changes are posted constitutes your acceptance of the updated policy.</p>
  </div></div></section></main>"""
    html += C.page_end(depth)
    write("privacy.html", html, slug="privacy.html", priority="0.2")

# ===========================================================================
# TERMS & CONDITIONS
# ===========================================================================
def build_terms():
    depth = 0
    html, body = interior_head(
        title=seo_title("Terms &amp; Conditions"),
        desc="Terms and conditions for Barta Window Washing, including scheduling, payment, insurance, and our SMS/text messaging communication policy.",
        slug="terms.html", eyebrow="Legal", h1="Terms &amp; Conditions",
        lead="Please review these terms before requesting a quote or using our services.",
        depth=depth, crumb_label="Terms", noindex=True)
    html += f"""<main id="main">{body}<section><div class="container"><div class="prose" style="margin-inline:auto">
    <p><em>Effective Date: October 2026</em></p>
    <h2>1. Acceptance of terms</h2>
    <p>By requesting a quote, scheduling a service, or otherwise using this website or {BIZ['name']}'s services, you ("Customer") agree to be bound by these Terms and Conditions. If you do not agree, please do not use our services.</p>
    <h2>2. Services</h2>
    <p>{BIZ['name']} provides professional residential and commercial exterior cleaning services, including window cleaning, gutter cleaning, solar panel cleaning, screen cleaning, window track detailing, and holiday light installation, throughout {BIZ['city']}, {BIZ['state']} and the surrounding western Twin Cities area. Quotes provided through this site are estimates based on the information you provide and are confirmed after an on-site or photo assessment. We reserve the right to decline or modify any service request at our discretion.</p>
    <h2>3. Scheduling and cancellations</h2>
    <p>Appointments can be scheduled by phone, text, email, or through this website. Please cancel or reschedule at least 24 hours ahead. Cancelling or rescheduling with less than 24 hours' notice, or a missed appointment, is a $50 late cancellation fee. There's no fee if we're the ones who reschedule.</p>
    <h2>4. Access to property</h2>
    <p>You agree to provide {BIZ['short']} reasonable access to the property on the scheduled service date, including unlocked gates and clear access to the areas being serviced. If access is not available at the time of arrival and no advance notice was given, the appointment may be treated as a late cancellation.</p>
    <h2>5. Payment</h2>
    <p>Payment is due upon completion of service unless other arrangements have been made in advance. We accept major debit and credit cards along with other payment methods communicated at the time of booking. Recurring membership plans are billed automatically according to the schedule selected at signup unless cancelled.</p>
    <h2>6. Satisfaction guarantee</h2>
    <p>Your satisfaction matters to us. Every service is backed by our 100% Satisfaction Guarantee, if you're not happy with the results, contact us and we'll return to make it right at no additional charge.</p>
    <h2>7. Limitation of liability</h2>
    <p>{BIZ['name']} takes reasonable precautions while performing services. However, we are not liable for:</p>
    <ul>
      <li>Pre-existing damage to windows, screens, frames, gutters, roofing, siding, or surrounding surfaces</li>
      <li>Damage caused by windows, frames, or fixtures that are improperly installed, aged, or structurally compromised</li>
      <li>Incidental or consequential damages arising from our services</li>
    </ul>
    <p>Our total liability for any claim arising out of or relating to our services will not exceed the amount paid for the specific service giving rise to the claim.</p>
    <h2>8. Insurance</h2>
    <p>{BIZ['name']} is fully insured for our operations. Proof of insurance is available upon request.</p>
    <h2>9. SMS communications</h2>
    <p>When you request a quote, you agree to receive text messages from {BIZ['name']} about your quote and service, such as appointment updates, reminders, and service notifications, at the phone number you provide. Message and data rates may apply, and message frequency varies. Reply STOP at any time to unsubscribe, or HELP for help. See our <a href="{C.rel(depth)}privacy.html">Privacy Policy</a> for more on how we handle your information.</p>
    <h2>10. Governing law</h2>
    <p>These Terms and Conditions are governed by and construed in accordance with the laws of the State of Minnesota, without regard to its conflict of law provisions. Any disputes arising from these terms or our services are subject to the exclusive jurisdiction of the courts located in Minnesota.</p>
    <h2>11. Modifications</h2>
    <p>We may update these Terms and Conditions from time to time. Updated terms will be posted on this page. Continued use of our services after changes are posted constitutes your acceptance of the updated terms.</p>
    <h2>12. Contact us</h2>
    <p>If you have questions about these Terms and Conditions, please contact us:</p>
    <p>{BIZ['legal_name']}<br>Email: <a href="mailto:{BIZ['email']}">{BIZ['email']}</a><br>Phone: {BIZ['phone_display']}<br>Address: {BIZ['street']}, {BIZ['city']}, {BIZ['state']} {BIZ['zip']}</p>
  </div></div></section></main>"""
    html += C.page_end(depth)
    write("terms.html", html, slug="terms.html", priority="0.2")

# ===========================================================================
# ACCESSIBILITY STATEMENT
# ===========================================================================
def build_accessibility():
    depth = 0
    html, body = interior_head(
        title=seo_title("Accessibility Statement"),
        desc="Accessibility statement for the Barta Window Washing website: the standards we aim for, the accessibility features built into this site, and how to reach us if you hit a barrier.",
        slug="accessibility.html", eyebrow="Accessibility", h1="Accessibility Statement",
        lead="We want everyone to be able to use this website comfortably, regardless of ability or technology.",
        depth=depth, crumb_label="Accessibility", noindex=True)
    html += f"""<main id="main">{body}<section><div class="container"><div class="prose" style="margin-inline:auto">
    <p><em>Last reviewed: August 2026</em></p>
    <h2>Our commitment</h2>
    <p>{BIZ['legal_name']} is committed to making this website accessible to as many people as possible, including people who use screen readers, keyboard navigation, or other assistive technologies. We aim to conform to the <a href="https://www.w3.org/TR/WCAG21/" rel="noopener">Web Content Accessibility Guidelines (WCAG) 2.1</a> at Level AA.</p>
    <h2>What we've built into this site</h2>
    <ul>
      <li>A "Skip to content" link at the top of every page for keyboard and screen-reader users</li>
      <li>Semantic HTML with one main heading per page and a logical heading order</li>
      <li>Descriptive alternative text on images</li>
      <li>Full keyboard operability with clearly visible focus indicators</li>
      <li>Animations and transitions that are reduced when your device requests reduced motion</li>
      <li>Text that scales with your browser settings and layouts that adapt to any screen size</li>
      <li>Form fields with visible labels and touch targets sized for easy use</li>
    </ul>
    <h2>Known limitations</h2>
    <p>Some content on this site comes from our social media feeds, and the wording of those posts isn't always something we can control. If any of that content is hard to use with assistive technology, contact us and we'll help directly.</p>
    <h2>Feedback and assistance</h2>
    <p>If you have difficulty using any part of this website, or would like information from it in another format, please reach out, we'll respond as quickly as we can, and we're always happy to provide quotes and scheduling by phone or email instead:</p>
    <p>{BIZ['legal_name']}<br>Email: <a href="mailto:{BIZ['email']}">{BIZ['email']}</a><br>Phone: <a href="tel:{BIZ['phone_href']}">{BIZ['phone_display']}</a></p>
    <h2>Continuous improvement</h2>
    <p>Accessibility is ongoing work, not a one-time checkbox. We review this site as we update it and fix accessibility issues as we find them or as they're reported to us.</p>
  </div></div></section></main>"""
    html += C.page_end(depth)
    write("accessibility.html", html, slug="accessibility.html", priority="0.2")

# ===========================================================================
# SITEMAP (human-readable page, separate from the machine sitemap.xml)
# ===========================================================================
def build_sitemap_page():
    depth = 0
    html, body = interior_head(
        title=seo_title("Sitemap"),
        desc=f"Every page on the {BIZ['name']} site in one place, all services, our service-area cities, blog posts, and company information.",
        slug="sitemap.html", eyebrow="Site map", h1="Sitemap",
        lead="Every page on our site, in one place.",
        depth=depth, crumb_label="Sitemap")

    def _cards(items):
        # (icon-name, label, href) tuples, reusing the homepage's area-card
        # pill styling so this page shares the same visual language.
        return "".join(
            f'<a class="area-card" href="{root}{href}">{icon(ic)} {label}</a>' for ic, label, href in items)

    root = C.rel(depth)
    main_pages = [
        ("house", "Home", "index.html"),
        ("user", "About Us", "about.html"),
        ("image", "Gallery", "gallery.html"),
        ("building", "Commercial Cleaning", "services/commercial-cleaning.html"),
        ("pin", "Service Areas", "service-areas.html"),
        ("star", "Reviews", "reviews.html"),
        ("sparkle", "Blog", "blog.html"),
        ("clipboard", "FAQs", "faqs.html"),
        ("dollar", "Financing", "financing.html"),
        ("calendar", "Get a Quote", "get-quote.html"),
        ("shield", "Privacy Policy", "privacy.html"),
        ("clipboard", "Terms &amp; Conditions", "terms.html"),
        ("user", "Accessibility", "accessibility.html"),
    ]
    service_items = [(s["icon"], s["name"], f"services/{s['slug']}.html") for s in SERVICES]
    area_items = [("pin", a["city"], f"areas/{a['slug']}.html") for a in PRIMARY_AREAS if a["slug"] not in REPLACED_AREAS]
    area_items += [("window", f"Window Cleaning in {c['city']}, MN", city_page_path(c)) for c in LIVE_CITY_PAGES]
    post_items = [("sparkle", p["title"], f"blog/{p['slug']}.html") for p in POSTS]

    def _section(title, items):
        return f"""<div class="section-head"><h2>{title}</h2></div>
      <div class="area-grid">{_cards(items)}</div>"""

    html += f"""<main id="main">{body}
  <section><div class="container">
    {_section("Main pages", main_pages)}
  </div></section>
  <section class="bg-mist"><div class="container">
    {_section("Services", service_items)}
  </div></section>
  <section><div class="container">
    {_section("Service areas", area_items)}
  </div></section>
  <section class="bg-mist"><div class="container">
    {_section("Blog posts", post_items)}
  </div></section>
  {C.cta_band(depth)}
  </main>"""
    html += C.page_end(depth)
    write("sitemap.html", html, slug="sitemap.html", priority="0.3")

# ===========================================================================
# 404 (custom error page)
# ===========================================================================
def build_404():
    """Static hosts (GitHub Pages included) serve this file's bytes for any
    unmatched URL without changing the address bar, so every relative path
    the shared nav/footer/CSS normally rely on (built assuming depth=0)
    would resolve against whatever nested path the visitor actually hit , 
    see the base_href note on components.head(). A <base> tag fixes that
    for the whole page without duplicating the nav/footer markup here."""
    depth = 0
    # Root-relative (no scheme/host) rather than an absolute production URL,
    # so this still resolves correctly under local/preview testing and any
    # other root-domain deploy, not just the final production domain, the
    # only case it doesn't cover is a GitHub Pages *project* page served
    # from a /reponame/ subpath instead of a domain root. The trailing
    # "/404.html" (not just "/") matters too: <base> resolves a bare
    # "#main" fragment against the full base path, so this keeps the
    # skip-link on this same page instead of sending it to the homepage.
    base_href = "/404.html"
    schema = [S.local_business(), S.organization(), S.website()]
    html = C.head(
        title=seo_title("Page Not Found"),
        desc=f"The page you're looking for can't be found. Visit the {BIZ['name']} homepage, browse our services, or request a free quote.",
        slug="404.html", depth=depth, schema=schema, noindex=True,
        canonical=BIZ["domain"] + "/404.html", base_href=base_href)
    html += C.nav(depth)
    html += f"""
<main id="main">
  <section class="phero" style="min-height:56vh;display:flex;align-items:center">
    <div class="container center">
      <span class="eyebrow" style="justify-content:center">404</span>
      <h1 class="mt-1">We can't find that page</h1>
      <p class="lead" style="max-width:560px;margin-inline:auto">The page you're looking for may have been moved, renamed, or no longer exists. Here are a few places to go instead.</p>
      <div class="hero-actions" style="justify-content:center;flex-wrap:wrap">
        <a class="btn btn-lg" href="index.html">Back to Homepage {icon('arrow')}</a>
        <a class="btn btn-lg btn-ghost" href="index.html#services">Browse Services</a>
        <a class="btn btn-lg btn-ghost" href="service-areas.html">Service Areas</a>
        <a class="btn btn-lg btn-ghost" href="get-quote.html">Get a Quote</a>
      </div>
      <p class="mt-3"><a href="tel:{BIZ['phone_href']}">{icon('phone')} {BIZ['phone_display']}</a></p>
    </div>
  </section>
</main>"""
    html += C.page_end(depth)
    write("404.html", html, slug="404.html", priority="0.1")

def build_expect():
    """expect.html, served at bartawindowwashing.com/expect: the video page
    the visit-scheduled text links to (owner, December 2026). A one-video
    page in the spirit of a VSL: the homepage "What to Expect" video up top,
    then a few short "before we arrive" notes and call/text buttons. No site
    menu, nothing to wander off to; the customer is already booked.
    noindex, so it stays out of search and the sitemap. Every note here is
    an existing Barta policy (barta-brain section 5), nothing new promised."""
    import hashlib
    depth = 0
    src = "assets/video/barta-ad.mp4"
    path = os.path.join(ROOT, src)
    if not os.path.exists(path):
        return
    with open(path, "rb") as f:
        vfp = hashlib.md5(f.read()).hexdigest()[:10]
    tips = [
        ("unlock", "Leave the gates unlocked",
         "You don't need to be home for outside windows, as long as we can get to every one of them."),
        ("clock", "We arrive in a window",
         "Your visit has an arrival window, not an exact time. We'll be there within it."),
        ("home", "Interior? Someone home",
         "If we're cleaning inside too, we just need someone there to let us in."),
        ("leaf", "Safe for pets and plants",
         "We use biodegradable products that are safe for kids, pets and gardens."),
    ]
    tip_icons = {
        "unlock": '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
        "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
        "home": '<path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-5h4v5"/>',
        "leaf": '<path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14Z"/><path d="M5 19 13 11"/>',
    }
    tips_html = "".join(
        f'<div class="ex-tip"><span class="ex-tip-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" '
        f'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{tip_icons[k]}</svg></span>'
        f'<div><h3>{t}</h3><p>{d}</p></div></div>' for k, t, d in tips)
    sms = "sms:" + BIZ["phone_href"]
    css = """<style>
.ex-page{background:#fff;color:var(--ink);min-height:100vh}
.ex-top{display:flex;justify-content:center;padding:22px 16px 6px}
.ex-top img{width:150px;height:auto}
.ex-hero{text-align:center;padding:18px 16px 0;max-width:940px;margin-inline:auto}
.ex-eyebrow{display:inline-flex;gap:8px;align-items:center;font:700 .8rem/1 var(--font-body);letter-spacing:.14em;text-transform:uppercase;color:#12945c;background:rgba(24,182,115,.1);border:1px solid rgba(24,182,115,.3);padding:8px 14px;border-radius:999px}
.ex-eyebrow i{width:7px;height:7px;border-radius:50%;background:#18b673;box-shadow:0 0 0 4px rgba(24,182,115,.2)}
.ex-hero h1{color:var(--ink);font-size:clamp(2rem,6.4vw,3.4rem);line-height:1.02;margin:16px 0 10px;letter-spacing:-.02em}
.ex-hero h1 em{font-style:normal;color:#fb4d3d}
.ex-hero p{color:var(--slate-500);font-size:1.05rem;margin:0 auto;max-width:520px}
.ex-video{position:relative;max-width:940px;width:calc(100% - 32px);margin:26px auto 0;padding:8px;border-radius:26px;background:#fff;border:1px solid var(--line);box-shadow:0 30px 70px -28px rgba(251,77,61,.4),var(--sh-md)}
.ex-video video{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:19px;background:#000}
.ex-play{position:absolute;inset:8px;border:0;border-radius:19px;background:linear-gradient(180deg,rgba(0,0,0,0) 40%,rgba(0,0,0,.55));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;cursor:pointer;color:#fff;font:600 .95rem/1 var(--font-body)}
.ex-play span.ring{width:84px;height:84px;border-radius:50%;background:#fb4d3d;display:grid;place-items:center;box-shadow:0 0 0 10px rgba(251,77,61,.25);animation:exPulse 2s ease-out infinite}
.ex-play svg{width:34px;height:34px;margin-left:5px}
.ex-play[hidden]{display:none}
@keyframes exPulse{0%{box-shadow:0 0 0 0 rgba(251,77,61,.55)}100%{box-shadow:0 0 0 22px rgba(251,77,61,0)}}
@media (prefers-reduced-motion:reduce){.ex-play span.ring{animation:none}}
.ex-sec{max-width:940px;margin:0 auto;padding:46px 16px 0}
.ex-sec h2{color:var(--ink);font-size:clamp(1.5rem,4.4vw,2.1rem);margin:0 0 18px;text-align:center}
.ex-tips{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
@media (max-width:640px){.ex-tips{grid-template-columns:1fr}}
.ex-tip{display:flex;gap:14px;align-items:flex-start;background:#fff;border:1px solid var(--line);box-shadow:var(--sh-sm);border-radius:18px;padding:18px}
.ex-tip-ic{flex:none;width:42px;height:42px;border-radius:12px;background:rgba(251,77,61,.1);color:#fb4d3d;display:grid;place-items:center}
.ex-tip-ic svg{width:22px;height:22px}
.ex-tip h3{color:var(--ink);font-size:1.08rem;margin:0 0 4px}
.ex-tip p{color:var(--slate-500);margin:0;font-size:.96rem;line-height:1.45}
.ex-promise{margin-top:14px;border-radius:18px;padding:20px 22px;background:linear-gradient(135deg,#fb4d3d,#ff6a3d);display:flex;gap:14px;align-items:center}
.ex-promise strong{display:block;color:#fff;-webkit-text-fill-color:#fff;background:none;font:700 1.15rem/1.2 var(--font-head)}
.ex-promise p{margin:3px 0 0;color:rgba(255,255,255,.92);font-size:.96rem}
.ex-promise svg{flex:none;width:34px;height:34px}
.ex-contact{text-align:center;padding:46px 16px 40px;max-width:560px;margin:0 auto}
.ex-contact p{color:var(--slate-500);margin:0 0 18px}
.ex-btns{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.ex-btns .btn{min-width:150px;justify-content:center}
.ex-btns a.btn.ex-btn-ghost,.ex-btns a.btn.ex-btn-ghost:visited{background:transparent!important;background-image:none!important;border:1.5px solid var(--ink)!important;color:var(--ink)!important;-webkit-text-fill-color:var(--ink)}
.ex-foot{text-align:center;color:var(--slate-400);font-size:.85rem;padding:0 16px 34px}
.ex-foot a{color:var(--slate-500)}
</style>"""
    html = C.head(
        title=seo_title("What to Expect on Service Day"),
        desc=f"A quick video on what to expect when {BIZ['name']} comes out, plus a few things to know before we arrive.",
        slug="expect", depth=depth, noindex=True,
        canonical=BIZ["domain"] + "/expect", extra_head=css,
        og_image="assets/video/barta-ad-poster.jpg")
    html = html.replace("\n<body>\n", '\n<body class="ex-page">\n', 1)
    html += f"""
<main id="main">
  <header class="ex-top"><a href="index.html"><img src="assets/img/logo-bww.png" alt="{BIZ['name']}" width="150" height="41"></a></header>
  <section class="ex-hero">
    <span class="ex-eyebrow"><i></i> You're on the schedule</span>
    <h1>Here's what to expect <em>on service day</em></h1>
    <p>A quick 45 second look at how we take care of your home, start to finish.</p>
  </section>
  <div class="ex-video">
    <video id="exVideo" controls playsinline preload="metadata" poster="assets/video/barta-ad-poster.jpg?v={vfp}"
      src="{src}?v={vfp}" aria-label="What to expect on service day with Barta Window Washing"></video>
    <button class="ex-play" id="exPlay" type="button" aria-label="Play the video">
      <span class="ring"><svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z"/></svg></span>
    </button>
  </div>

  <section class="ex-sec">
    <h2>Before we arrive</h2>
    <div class="ex-tips">{tips_html}</div>
    <div class="ex-promise">
      <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/><path d="m9 12 2 2 4-4"/></svg>
      <div><strong>100% Satisfaction Guarantee</strong><p>If anything isn't right, we come back and re-clean it free.</p></div>
    </div>
  </section>

  <section class="ex-contact">
    <h2 style="color:var(--ink);font-size:clamp(1.4rem,4vw,1.9rem);margin:0 0 8px">Questions or need to move it?</h2>
    <p>Call or text us anytime. If you need to reschedule, just give us 48 hours notice.</p>
    <div class="ex-btns">
      <a class="btn" href="tel:{BIZ['phone_href']}">{icon('phone')} Call</a>
      <a class="btn ex-btn-ghost" href="{sms}">Text us</a>
    </div>
  </section>
  <p class="ex-foot">{BIZ['name']} · {BIZ['phone_display']} · <a href="index.html">bartawindowwashing.com</a></p>
</main>
<script>
(function(){{var v=document.getElementById('exVideo'),b=document.getElementById('exPlay');if(!v||!b)return;
v.removeAttribute('controls');
b.addEventListener('click',function(){{b.hidden=true;v.setAttribute('controls','');var p=v.play();if(p&&p.catch)p.catch(function(){{}});}});
v.addEventListener('play',function(){{b.hidden=true;v.setAttribute('controls','');}});}})();
</script>
</body>
</html>"""
    write("expect.html", html, slug="expect")

def build_instagram_callback():
    """One-time OAuth redirect target for connecting the Instagram feed
    (see build/instagram_sync.py). Instagram requires a real HTTPS URL to
    redirect back to after login; this page just lifts the ?code= param
    out of the address bar into a copyable box so the owner doesn't have
    to select it out of a URL by hand. Never linked from anywhere on the
    site and excluded from the sitemap/search index, it's a setup
    utility, not a page visitors should ever land on."""
    depth = 0
    schema = [S.local_business(), S.organization(), S.website()]
    html = C.head(
        title=seo_title("Instagram Connect"),
        desc="Instagram connection utility page.",
        slug="instagram-callback.html", depth=depth, schema=schema, noindex=True)
    html += C.nav(depth)
    html += f"""
<main id="main">
  <section class="phero" style="min-height:56vh;display:flex;align-items:center">
    <div class="container center" style="max-width:560px">
      <span class="eyebrow" style="justify-content:center">Setup</span>
      <h1 class="mt-1">Instagram connection code</h1>
      <p class="lead" id="ig-status">Waiting for a code in the URL…</p>
      <div class="field mt-2" style="max-width:480px;margin-inline:auto">
        <input type="text" id="ig-code" readonly style="text-align:center;font-family:monospace" placeholder="No code found">
      </div>
      <button type="button" class="btn mt-2" id="ig-copy">Copy code</button>
    </div>
  </section>
</main>
<script>
  (function() {{
    var params = new URLSearchParams(window.location.search);
    var code = params.get('code');
    var input = document.getElementById('ig-code');
    var status = document.getElementById('ig-status');
    var copyBtn = document.getElementById('ig-copy');
    if (code) {{
      input.value = code;
      status.textContent = 'Copy this code and send it back.';
    }} else {{
      status.textContent = params.get('error_description') || 'No code found in the URL, did the login step fail?';
      copyBtn.disabled = true;
    }}
    copyBtn.addEventListener('click', function() {{
      input.select();
      navigator.clipboard.writeText(input.value).then(function() {{
        copyBtn.textContent = 'Copied!';
      }});
    }});
  }})();
</script>"""
    html += C.page_end(depth)
    write("instagram-callback.html", html, slug="instagram-callback.html", priority="0.0")

# ===========================================================================
# BLOG HUB + POSTS
# ===========================================================================
# Real photo per post (matched to topic) instead of a generic placeholder , 
# reused for both the blog.html card thumbnail and the post's own header.
_BLOG_PHOTOS = {
    "how-often-clean-windows-minnesota": "assets/img/fall-water-fed-pole-under-eaves.jpg",
    "gutter-cleaning-checklist-fall": "assets/img/svc-gutter-cleaning.jpg",
    "hard-water-stains-windows": "assets/img/fall-water-fed-brush-closeup.jpg",
    "winter-prep-checklist-minnesota": "assets/img/svc-christmas-light-installation.jpg",
    "spring-exterior-cleaning-checklist": "assets/img/fall-water-fed-pole-smiling-back.jpg",
    "window-cleaning-mistakes-to-avoid": "assets/img/fall-squeegee-hands-closeup.jpg",
}

def build_blog():
    depth = 0
    cards = ""
    for i, p in enumerate(POSTS):
        img = _BLOG_PHOTOS.get(p["slug"], "assets/img/hero-home.jpg")
        alt = IMAGE_ALT.get(img, p["title"])
        cards += f"""<a class="card reveal" data-delay="{i%3}" href="blog/{p['slug']}.html" style="display:flex;flex-direction:column">
        {C.photo(img, alt, ratio="16/9", depth=depth)}
        <span class="pill mt-2" style="align-self:flex-start;background:var(--mist-2);border:0;color:var(--blue-600)">{p['cat']}</span>
        <h2 class="mt-1" style="font-size:1.2rem">{p['title']}</h2>
        <p class="mt-1" style="font-size:.95rem">{p['excerpt']}</p>
        <span class="more">Read article {icon('arrow')}</span>
        <span style="font-size:.8rem;color:var(--slate-400);margin-top:6px">{p['date']} · {p['read']} read</span></a>"""
    html, body = interior_head(
        title=seo_title("Blog, Exterior Cleaning Tips &amp; Guides"),
        desc="Expert tips on window cleaning, gutter care, and seasonal home maintenance from Barta Window Washing in Delano, MN.",
        slug="blog.html", eyebrow="Blog", og_image="assets/img/fall-towel-profile.jpg",
        hero_photo="assets/img/fall-towel-profile.jpg",
        h1="Tips, guides &amp; exterior care advice",
        lead="Practical, no-nonsense advice from the Barta team to help you protect and beautify your home year-round.",
        depth=depth, crumb_label="Blog", primary_kw="window cleaning tips Minnesota")
    html += f"""<main id="main">{body}
  <section><div class="container"><div class="grid cols-3">{cards}</div></div></section>
  {C.cta_band(depth)}
</main>"""
    html += C.page_end(depth)
    write("blog.html", html, slug="blog.html", priority="0.6")

def build_post(p, idx):
    depth = 1
    others = [x for x in POSTS if x["slug"] != p["slug"]][:3]
    rel_html = "".join(f'<li><a href="{o["slug"]}.html" style="color:var(--blue-600);font-weight:600">{o["title"]}</a></li>' for o in others)
    post_img = _BLOG_PHOTOS.get(p["slug"], "assets/img/hero-home.jpg")
    post_alt = IMAGE_ALT.get(post_img, p["title"])
    body_paras = {
        "how-often-clean-windows-minnesota": [
            ("Why Minnesota windows get dirty faster", "Between spring tree pollen, summer dust and lawn debris, autumn's falling leaves, and winter's salt and ice, Minnesota glass takes a beating every season. Add hard water from sprinklers and a north side that grows algae, and most homes need more frequent cleaning than the national average."),
            ("Our recommended schedule", "For most homes, we recommend cleaning exterior windows twice per year, once in late spring after the pollen settles, and once in early fall before the leaves fly. Interior glass benefits from an annual cleaning, ideally paired with screen washing. Homes near lakes, gravel roads, or heavy trees may want a third visit."),
            ("Signs it's time", "Don't wait for the calendar if you notice spotting, a hazy film, visible pollen, or screens dulling your view. Catching buildup early keeps glass easier to clean and prevents hard-water etching that's far harder to remove later."),
            ("Make it automatic", "The easiest approach? A maintenance plan. We schedule your cleanings at the ideal times, send reminders, and handle everything, so your windows stay clear without you tracking a single date."),
        ],
        "gutter-cleaning-checklist-fall": [
            ("Why fall is critical", "Clogged gutters in winter mean ice dams, overflow, and water pooling against your foundation. Clearing them before the first freeze is one of the cheapest, highest-impact things you can do to protect your home."),
            ("The checklist", "Clear all gutters of leaves and debris by hand. Flush downspouts and confirm water flows freely to the ground and away from the house. Check for sagging sections and loose hangers. Inspect seams for leaks. Look at the roof edge for damage or missing shingles."),
            ("Don't forget the extensions", "Make sure downspout extensions carry water at least four to six feet away from your foundation. Water pooling at the base of your home is a leading cause of basement leaks and foundation issues."),
            ("Let us handle it", "Fall gutter cleaning means ladders, heights, and a mess to haul away. Our crew clears everything by hand, flushes every downspout, bags the debris, and gives you a free inspection report, usually in a single visit."),
        ],
        "hard-water-stains-windows": [
            ("What's actually causing the haze", "Hard water stains come from minerals, mostly calcium and magnesium, left behind when water evaporates off glass. In Minnesota, the two biggest sources are sprinkler overspray hitting windows all summer and rain mixing with minerals in siding or hard water runoff. The water evaporates; the minerals stay, bonding to the glass surface."),
            ("Why regular cleaning doesn't fix it", "A squeegee and glass cleaner remove dirt and grime, but they can't dissolve mineral deposits that have already bonded to the surface. If your windows still look cloudy or spotted right after a normal cleaning, what you're seeing is mineral buildup, not dirt, it needs a different approach entirely."),
            ("What actually removes it", "Professional restoration uses mineral-dissolving compounds and technique matched to how heavy the buildup is. Light-to-moderate staining usually lifts in one treatment. Years of untreated buildup can etch the glass itself, which limits how much clarity comes back, an honest inspection before starting tells you which situation you're in."),
            ("Preventing it from coming back", "If sprinklers are the cause, the simplest fix is redirecting the head so it doesn't hit the glass. For homes where hard water exposure is unavoidable, a protective glass coating applied after restoration makes it harder for new deposits to bond, so spots wipe away more easily going forward."),
        ],
        "winter-prep-checklist-minnesota": [
            ("Gutters first", "Ice dams form when melting snow refreezes in clogged gutters and backs up under your shingles. Clearing gutters and confirming downspouts drain freely before the first hard freeze is the single most effective thing you can do to prevent winter roof leaks."),
            ("Check your roof while you still can", "Once snow sticks around, a real roof inspection isn't practical until spring. Look now for missing or lifted shingles, and note any black streaking, algae left untreated all winter has months to keep spreading before you can address it."),
            ("Windows and screens", "Store or clean screens before winter rather than leaving them dusty in the frame, pollen and grime left all season are harder to remove in spring. If storm windows or interior glass show hard-water spotting from summer sprinklers, treating it now means a clearer view all winter."),
        ],
        "spring-exterior-cleaning-checklist": [
            ("Start with gutters and the roofline", "Winter is hard on gutters, ice, debris, and heavy snow can loosen hangers or leave leaves frozen in place since fall. Clear them first and confirm downspouts flow freely before you tackle anything else, since a clogged system undoes work done lower down the house."),
            ("Screens and tracks", "Winter packs sand and grit into window tracks and leaves a film of dust on every screen. Washing screens and vacuuming tracks in spring keeps windows sliding smoothly and stops that grit from working its way back onto clean glass."),
            ("Windows last", "Clean windows and screens after the gutters and roofline are done, otherwise debris and dirty runoff from up top just lands back on freshly cleaned glass. This is also when hard-water spots from a full season of sprinklers tend to be most visible."),
        ],
        "window-cleaning-mistakes-to-avoid": [
            ("Cleaning in direct sunlight", "Glass cleaner dries almost instantly in direct sun, leaving streaks behind before you can wipe it off evenly. Professionals work in shade or on overcast days for exactly this reason, it has nothing to do with the product and everything to do with timing."),
            ("Paper towels and newspaper", "Both leave behind lint or ink residue and don't absorb water evenly, which is what causes streaking. A microfiber cloth or a proper squeegee pulls water off in one clean pass instead of smearing it around the glass."),
            ("Dish soap as glass cleaner", "Dish soap is formulated to cut grease, not to rinse cleanly off glass, it often leaves a filmy residue that actually attracts dust faster afterward. A dedicated glass cleaner or a vinegar-water solution rinses clean without that buildup."),
            ("Ignoring the frames, sills, and tracks", "Spotless glass next to a dirty track or grime-lined sill still looks unfinished, and dirt sitting in the track eventually works its way back onto the glass anyway. Wiping down the whole frame, not just the pane, is what makes a cleaning job actually look complete."),
        ],
    }
    paras = body_paras.get(p["slug"], [("Coming soon", "Full article content goes here.")])
    article = "".join(f"<h2>{h}</h2><p>{txt}</p>" for h, txt in paras)
    schema = BASE_SCHEMA + [{
        "@context": "https://schema.org", "@type": "BlogPosting",
        "headline": p["title"], "datePublished": p["date"], "dateModified": p["date"],
        "author": {"@type": "Organization", "name": BIZ["name"]},
        "publisher": {"@id": BIZ["domain"] + "/#org"},
        "description": p["excerpt"], "url": BIZ["domain"] + "/blog/" + p["slug"] + ".html",
        "articleSection": p["cat"],
        # image + mainEntityOfPage are what make a BlogPosting eligible for the
        # image-bearing treatment in search and Discover; without them Google
        # has no declared visual for the article.
        "image": BIZ["domain"] + "/" + post_img,
        "mainEntityOfPage": {"@type": "WebPage",
                             "@id": BIZ["domain"] + "/blog/" + p["slug"] + ".html"},
    }, S.breadcrumb([
        ("Home", BIZ["domain"] + "/"),
        ("Blog", BIZ["domain"] + "/blog.html"),
        (p["title"], BIZ["domain"] + "/blog/" + p["slug"] + ".html"),
    ])]
    html = C.head(title=seo_title(p.get("seo_title") or p["title"]), desc=p["excerpt"],
                  slug=f"blog/{p['slug']}.html", depth=depth, schema=schema, og_type="article",
                  og_image=post_img)
    html += C.nav(depth)
    html += f"""<main id="main">
  <section class="phero"><div class="container">
    {C.crumbs([("Home", "../index.html"), ("Blog", "../blog.html"), (p['title'], None)])}
    <div style="max-width:760px">
      <span class="eyebrow">{p['cat']} · {p['read']} read</span>
      <h1 class="mt-1">{p['title']}</h1>
      <p class="lead">{p['excerpt']}</p>
    </div>
  </div></section>
  <section><div class="container">
    <div class="reveal" style="max-width:900px;margin-inline:auto">{C.photo(post_img, post_alt, ratio="16/9", depth=depth)}</div>
  </div></section>
  <section><div class="container"><div class="split" style="grid-template-columns:1fr 320px;align-items:start">
    <article class="prose reveal">{article}
      <div class="card mt-4" style="background:var(--mist);border:0">
        <h3 style="font-size:1.25rem">Want it handled for you?</h3>
        <p class="mt-1">Skip the ladder and let Barta take care of it. Get a free, no-obligation quote today.</p>
        <a class="btn mt-2" href="../get-quote.html">Get my free quote {icon('arrow')}</a>
      </div>
    </article>
    <aside class="reveal">
      <div class="card"><h4>Related reading</h4><ul class="mt-2" style="display:grid;gap:12px">{rel_html}</ul></div>
      <div class="card mt-2" style="background:var(--grad-deep);color:#fff">
        <h4 style="color:#fff">Free quote</h4>
        <p style="color:rgba(255,255,255,.8);margin-top:8px">Free pricing, no obligation.</p>
        <a class="btn btn-light btn-block mt-2" href="../get-quote.html">Get started {icon('arrow')}</a>
      </div>
    </aside>
  </div></div></section>
</main>"""
    html += C.page_end(depth)
    write(f"blog/{p['slug']}.html", html, slug=f"blog/{p['slug']}.html", priority="0.5")

# ===========================================================================
# LANDING PAGES (conversion-focused)
# ===========================================================================
LANDING = [
    {"slug": "free-window-cleaning-quote", "svc": "exterior-window-cleaning", "h1": "Free Window Cleaning Quote in Delano, MN",
     "headline": "Streak-free windows, zero hassle, get your free quote today",
     "kw": "free window cleaning quote Delano MN",
     "guarantee": "Streak-Free Guarantee: if it streaks, we re-clean it free."},
    {"slug": "free-gutter-cleaning-estimate", "svc": "gutter-cleaning", "h1": "Free Gutter Cleaning Estimate in Delano, MN",
     "headline": "Protect your home from clogged gutters, get your free estimate",
     "kw": "free gutter cleaning estimate Delano MN",
     "guarantee": "Flow Guarantee: every downspout flushed and tested, debris hauled away."},
    {"slug": "commercial-quote", "svc": "commercial-cleaning", "h1": "Free Commercial Cleaning Quote, Western Twin Cities",
     "headline": "Reliable commercial exterior cleaning, request your free quote",
     "kw": "commercial cleaning quote Twin Cities MN",
     "guarantee": "Dependability Guarantee: scheduled, insured, and always on time."},
    {"slug": "holiday-lighting-estimate", "svc": "christmas-light-installation", "h1": "Holiday Lighting Estimate in Delano, MN",
     "headline": "Skip the cold ladder, get a free custom holiday lighting estimate",
     "kw": "Christmas light installation estimate Delano MN",
     "guarantee": "Worry-Free Guarantee: we design, install, maintain, and take it all down."},
]

def build_landing(L):
    depth = 1
    svc = next((s for s in SERVICES if s["slug"] == L["svc"]), None) if L["svc"] else None
    benefits = (svc["benefits"] if svc else [
        ("One reliable vendor", "Every building, every service, one point of contact."),
        ("Fully insured", "Comprehensive coverage on every commercial job."),
        ("Flexible scheduling", "We work around your hours and your tenants."),
        ("Spotless impressions", "Clean glass and entries that win customers."),
    ])
    ben_html = "".join(f'<div class="feature reveal" data-delay="{i%2}"><span class="ic">{icon("check")}</span><div><h3>{t}</h3><p>{d}</p></div></div>'
                       for i, (t, d) in enumerate(benefits))
    reviews_html = "".join(C.review_card(*r, delay=i % 3) for i, r in enumerate(REVIEWS[:3]))
    lp_faqs = [
        ("How does the quote process work?", "Tell us about your home and the services you need, and we'll put together clear, upfront pricing. Many quotes can be priced without an on-site visit."),
        ("Is the quote really free?", "Yes, 100% free and no obligation. We'll give you clear, upfront, all-in pricing with no pressure and no hidden fees."),
        ("Are you insured?", "Absolutely. Barta is fully insured."),
        ("What if I'm not satisfied?", "Every service is backed by our 100% Satisfaction Guarantee. If anything isn't right, we make it right, free."),
    ]
    schema = BASE_SCHEMA + [S.faq_schema(lp_faqs)]
    trust = "".join(f'<li>{icon("check-circle")} {t}</li>' for t in [
        f"{BIZ['rating']}★ from {BIZ['review_count']} reviews", "Fully insured",
        "Free, no-obligation quotes", "100% satisfaction guarantee", "Family-owned &amp; local"])
    html = C.head(title=seo_title(L.get("seo_title") or L["h1"]),
                  desc=f"{L['headline'].replace('&amp;','&')}. Insured & guaranteed. Serving Delano & the western Twin Cities. Get your free, no-obligation quote from Barta now!",
                  slug=f"landing/{L['slug']}.html", depth=depth, schema=schema, primary_kw=L["kw"], noindex=True)
    html += C.nav(depth)
    html += f"""<main id="main">
  <section class="phero"><div class="container"><div class="hero-grid">
    <div>
      <div class="hero-rating" style="background:#fff;border:1px solid var(--line);color:var(--slate-700)">{stars_row()}<span>{BIZ['rating']}/5 · {BIZ['review_count']} reviews</span></div>
      <h1 class="mt-1">{L['headline']}</h1>
      <p class="lead">Trusted, family-owned exterior cleaning across the western Twin Cities. Get clear, upfront pricing with no pressure and no obligation.</p>
      <ul class="hero-trust">
        <li>{icon('shield')} Fully insured</li>
        <li>{icon('check-circle')} {L['guarantee'].split(':')[0]}</li>
        <li>{icon('clock')} Free, easy quotes</li>
      </ul>
    </div>
    <div>{C.lead_form(depth, heading="Get My Free Quote", sub="Free pricing. No obligation.", svc_default=L['svc'])}</div>
  </div></div></section>

  <section class="section-tight bg-mist"><div class="container">{C.trust_badges()}</div></section>

  <section><div class="container"><div class="split">
    <div class="reveal"><span class="eyebrow">Why Barta</span><h2 class="mt-1">Benefits you'll notice</h2>
      <div class="mt-3" style="display:grid;gap:22px">{ben_html}</div>
    </div>
    <div class="reveal">{C.ba_slider(depth=depth, name="ba1", sizes="(max-width: 960px) 100vw, 50vw")}</div>
  </div></div></section>

  <section class="bg-deep"><div class="container">
    <div class="cta-band" style="background:transparent;padding:0">
      <span class="eyebrow" style="color:#ff9b86;justify-content:center">Our promise to you</span>
      <h2 class="mt-1">{L['guarantee']}</h2>
      <p>Backed by our 100% satisfaction guarantee. If you're not thrilled, we make it right, free.</p>
    </div>
  </div></section>

  <section><div class="container">
    <div class="section-head center"><span class="eyebrow">Real reviews</span><h2>Loved by your neighbors</h2></div>
    {C.reviews_block(None, reviews_html, depth)}
  </div></section>

  <section class="bg-mist"><div class="container"><div class="hero-grid">
    <div class="reveal"><span class="eyebrow">No risk</span><h2 class="mt-1">Why request your quote now</h2>
      <ul class="checklist mt-2" style="font-size:1.05rem">{trust}</ul>
      <a class="btn mt-3" href="tel:{BIZ['phone_href']}">{icon('phone')} Or call {BIZ['phone_display']}</a>
    </div>
    <div class="reveal">{C.faq_block(lp_faqs)}</div>
  </div></div></section>

  {C.cta_band(depth, heading="Claim your free quote today", text="There's zero obligation. Let's make your property shine.")}
</main>"""
    html += C.page_end(depth)
    write(f"landing/{L['slug']}.html", html, slug=f"landing/{L['slug']}.html", priority="0.8")

# ===========================================================================
# STATIC ASSETS: images, sitemap, robots, manifest, favicon
# ===========================================================================
def gradient_svg(stops, w=800, h=500):
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d">' % (w, h, w, h)) + stops + '</svg>'

def build_images():
    # Before/after placeholder pairs, "before" muted/grimy, "after" bright/clean.
    pairs = {
        "ba1": ("#6b6f63", "#8a8f80", "Window, before", "Window, after"),
        "ba3": ("#5f6660", "#7d847d", "Roof, before", "Roof, after"),
    }
    for name, (b1, b2, blabel, alabel) in pairs.items():
        if name in C.BA_REAL_PHOTOS:
            continue  # real photo on disk, don't overwrite with a placeholder
        before = gradient_svg(
            f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{b1}"/><stop offset="1" stop-color="{b2}"/></linearGradient>'
            f'<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.28"/></feComponentTransfer></filter></defs>'
            f'<rect width="800" height="500" fill="url(#g)"/><rect width="800" height="500" filter="url(#n)" opacity="0.5"/>'
            f'<g opacity="0.3" stroke="#3a3a30" stroke-width="3"><path d="M0 120 H800 M0 250 H800 M0 380 H800 M260 0 V500 M530 0 V500"/></g>'
            f'<text x="40" y="460" font-family="sans-serif" font-size="26" fill="#ffffff" opacity="0.85">{blabel}</text>')
        # "after" = clean, bright glass with a subtle coral sky accent
        after = gradient_svg(
            f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eef0f3"/><stop offset="1" stop-color="#ffffff"/></linearGradient>'
            f'<radialGradient id="s" cx="0.8" cy="0.18" r="0.5"><stop offset="0" stop-color="#ffd9d0"/><stop offset="1" stop-color="#ffd9d0" stop-opacity="0"/></radialGradient></defs>'
            f'<rect width="800" height="500" fill="url(#g)"/><rect width="800" height="500" fill="url(#s)"/>'
            f'<g opacity="0.22" stroke="#9aa0a8" stroke-width="2"><path d="M0 120 H800 M0 250 H800 M0 380 H800 M260 0 V500 M530 0 V500"/></g>'
            f'<g opacity="0.5" fill="#ffffff"><circle cx="640" cy="110" r="60"/><circle cx="690" cy="80" r="26"/></g>'
            f'<text x="40" y="460" font-family="sans-serif" font-size="26" fill="#16161b">{alabel}</text>')
        write_asset(f"assets/img/{name}-before.svg", before)
        write_asset(f"assets/img/{name}-after.svg", after)

    # Favicon, black square with the coral // mark. Full-bleed on purpose:
    # Google crops search-result favicons to a circle, so the background must
    # reach the canvas edge (rx kept under the circle's diagonal cut, ~13px,
    # so the corners never notch the circle) and the mark is scaled up 15%
    # while staying inside the circle-safe zone so nothing clips.
    favicon = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
               '<rect width="64" height="64" rx="10" fill="#111116"/>'
               '<g fill="#fb4d3d" transform="translate(32 32) scale(1.15) translate(-36.5 -32)">'
               '<path d="M27 14 H38 L27 50 H16 Z"/><path d="M46 14 H57 L46 50 H35 Z"/></g></svg>')
    write_asset("assets/img/favicon.svg", favicon)

    # Standalone logo lockup (coral // + BARTA wordmark) for email sigs, etc.
    logo = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 150" width="520" height="150">'
            '<g fill="#fb4d3d"><path d="M40 25 H72 L36 125 H4 Z"/><path d="M96 25 H128 L92 125 H60 Z"/></g>'
            '<text x="150" y="103" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="92" font-weight="800" letter-spacing="2" fill="#16161b">BARTA</text>'
            '<text x="152" y="132" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="20" font-weight="700" letter-spacing="9" fill="#67676f">WINDOW WASHING</text></svg>')
    write_asset("assets/img/logo.svg", logo)

    # Header logo lockup matching the official Barta mark (coral // + bold BARTA).
    # Black wordmark for light backgrounds (nav/drawer); white for dark (footer).
    def _logo(text_fill):
        return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 548 120" width="548" height="120">'
                '<g fill="#fb4d3d"><path d="M44 16 H84 L46 104 H6 Z"/><path d="M104 16 H144 L106 104 H66 Z"/></g>'
                f'<text x="166" y="93" font-family="\'Arial Black\',\'Helvetica Neue\',Arial,sans-serif" '
                f'font-size="92" font-weight="900" letter-spacing="0" fill="{text_fill}">BARTA</text></svg>')
    write_asset("assets/img/logo-barta.svg", _logo("#16161b"))
    write_asset("assets/img/logo-barta-white.svg", _logo("#ffffff"))

    # OG cover, black with coral // mark + wordmark
    og = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">'
          '<rect width="1200" height="630" fill="#111116"/>'
          '<circle cx="1010" cy="110" r="240" fill="#fb4d3d" opacity="0.20"/><circle cx="120" cy="560" r="210" fill="#ff6a3d" opacity="0.16"/>'
          '<g fill="#fb4d3d"><path d="M84 118 H120 L82 232 H46 Z"/><path d="M146 118 H182 L144 232 H108 Z"/></g>'
          '<text x="210" y="210" font-family="Arial, sans-serif" font-size="34" font-weight="700" letter-spacing="6" fill="#ff9b86">BARTA WINDOW WASHING</text>'
          '<text x="80" y="380" font-family="Arial, sans-serif" font-size="80" font-weight="800" fill="#ffffff">The clearest view</text>'
          '<text x="80" y="470" font-family="Arial, sans-serif" font-size="80" font-weight="800" fill="#ffffff">in Delano starts here.</text>'
          '<text x="80" y="548" font-family="Arial, sans-serif" font-size="31" fill="#c9c9cf">Premium exterior cleaning · 5.0★ · Fully insured</text></svg>')
    write_asset("assets/img/og-cover.svg", og)

def write_asset(relpath, content):
    path = os.path.join(ROOT, relpath)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)

def build_meta_files():
    # robots.txt
    write_asset("robots.txt", f"User-agent: *\nAllow: /\nDisallow: /admin/\n\nSitemap: {BIZ['domain']}/sitemap.xml\n")
    # manifest
    write_asset("site.webmanifest",
        '{"name":"Barta Window Washing","short_name":"Barta","start_url":"/","display":"standalone",'
        '"background_color":"#ffffff","theme_color":"#16161b","icons":[{"src":"/assets/img/favicon.svg","sizes":"any","type":"image/svg+xml"}]}')
    # sitemap, <lastmod> is only included where we actually know a real
    # modification date (blog posts carry one in sitedata.POSTS); every other
    # page type has no tracked per-page date, so we omit lastmod rather than
    # stamp every URL with today's date, which isn't true and isn't useful.
    post_dates = {f"blog/{p['slug']}.html": p["date"] for p in POSTS}
    urls = ""
    for relpath, slug, priority in PAGES:
        loc = BIZ["domain"] + _clean_path("/" + (slug if slug else ""))
        lastmod_tag = f"<lastmod>{post_dates[slug]}</lastmod>" if slug in post_dates else ""
        urls += f"  <url><loc>{loc}</loc>{lastmod_tag}<priority>{priority}</priority></url>\n"
    sitemap = ('<?xml version="1.0" encoding="UTF-8"?>\n'
               '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '</urlset>\n')
    write_asset("sitemap.xml", sitemap)
    build_redirects()

# Permanent 301s from the old Wix site's URLs to their new homes, served by
# Netlify via the generated _redirects file (inert on GitHub Pages). Every
# entry here is a URL verified from the old site's actual Wix sitemap, no
# guessed slugs and no wildcards; add new rules only for URLs confirmed via
# the old sitemap, Search Console, or known backlinks. The rules are forced
# ("301!") so Netlify's static-file shadowing / pretty-URL resolution can
# never serve content at the old path instead of redirecting; that makes a
# collision with a real file a silent content-hider, so build_redirects()
# verifies each destination exists and no source path matches a real file.
WIX_REDIRECTS = [
    ("/about",                    "/about.html"),
    ("/accessibility-statement",  "/accessibility.html"),
    ("/service-area",             "/service-areas.html"),
    ("/softwashing",              "/services/soft-washing.html"),
    ("/windowwashing",            "/services/exterior-window-cleaning.html"),
    ("/pressurewashing",          "/services/pressure-washing.html"),
    ("/privacy-policy",           "/privacy.html"),
    ("/contact",                  "/get-quote.html"),
    ("/guttercleaning",           "/services/gutter-cleaning.html"),
    ("/faq",                      "/faqs.html"),
    ("/cookie-policy",            "/privacy.html#cookies"),
    ("/plymouth-window-cleaning", "/areas/plymouth.html"),
]

# Pages for services the business no longer offers: soft washing, pressure
# washing and house washing (a soft wash under another name), removed in
# October 2026 at the owner's direction, with the blog post and ad landing
# pages that sold them. The build deletes any leftover copy of each page
# (they were generated output) and _redirects sends the old URL somewhere
# useful, so bookmarks, old ads and search results never land on a 404.
REMOVED_PAGES = {
    "services/soft-washing.html":                 "/",
    "services/pressure-washing.html":             "/",
    "services/house-washing.html":                "/",
    "blog/soft-washing-vs-pressure-washing.html": "/blog.html",
    "landing/free-pressure-washing-quote.html":   "/",
    "landing/house-washing-estimate.html":        "/",
    # The owner doesn't want a separate hard-water page (October 2026); the
    # treatment is still mentioned as part of window cleaning, so its old
    # address goes to the exterior window cleaning page.
    "services/hard-water-stain-removal.html":     "/services/exterior-window-cleaning.html",
}

def remove_retired_pages():
    for rel in REMOVED_PAGES:
        path = os.path.join(ROOT, rel)
        if os.path.exists(path):
            os.remove(path)

# ---------------------------------------------------------------------------
# CLEAN ADDRESSES
# Pages are linked as /about, /services/gutter-cleaning and / instead of
# about.html, services/gutter-cleaning.html and index.html (the owner asked
# for links without the ".html"). The files keep their names; _redirects
# serves each one at its clean address, and the old .html addresses still
# work, so nothing already bookmarked, texted or indexed breaks. Canonical
# tags, og:url, JSON-LD and the sitemap all name the clean address, which
# is how Google moves its results over.
# ---------------------------------------------------------------------------
# Pages whose address must stay exactly as it is: the 404 page is served at
# whatever address was missing, and the Instagram login callback's address
# is registered with Meta.
KEEP_ADDRESS = {"404.html", "instagram-callback.html"}

def _cleanable_pages():
    return {r.replace(os.sep, "/") for r in WRITTEN} - KEEP_ADDRESS

def _clean_path(path):
    """"/about.html" -> "/about", "/index.html" -> "/", "/x/index.html" -> "/x/".
    Root-absolute paths only; anything not a cleanable page comes back as is."""
    rel = path.lstrip("/")
    if rel not in _cleanable_pages():
        return path
    if rel == "index.html" or rel.endswith("/index.html"):
        return path[:-len("index.html")]
    return path[:-len(".html")]

_HREF_RE = re.compile(r'(href=)(["\'])([^"\'<>\s]*?)\.html((?:[?#][^"\'<>]*)?)\2')
_ABS_RE = re.compile(re.escape(BIZ["domain"]) + r'(/[A-Za-z0-9_\-./]*?\.html)(?![A-Za-z0-9_\-])')
_BASE_RE = re.compile(r'<base\s+href=["\']([^"\']*)["\']', re.I)
_CHARSET_RE = re.compile(r'<meta charset=[^>]*>', re.I)

# Runs first in <head>, before Google Analytics: saves the full address
# (utm tags and all) for GA's page_location, then shows the visitor a clean
# one: the utm_* tracking tags dropped, and /about.html shown as /about. Only
# this page's own .html address is renamed (never a rewritten address such
# as /r/CODE), and only to the address _redirects serves it at, so a refresh
# lands on the same page.
_CLEAN_JS = ("<script>(function(){try{var l=location,u=new URL(l.href),h=%s,c=%s;"
             "if(h&&u.pathname===h)u.pathname=c;window.__b3loc=u.href;var k=[];"
             "u.searchParams.forEach(function(v,n){if(/^utm_/i.test(n))k.push(n);});"
             "k.forEach(function(n){u.searchParams.delete(n);});"
             "if(u.href!==l.href)history.replaceState(history.state,'',u.pathname+u.search+u.hash);"
             "}catch(e){}})();</script>")

def clean_urls():
    """Rewrite every built page's own links to their clean addresses and add
    the address-bar clean-up script. Runs once, after every page is written."""
    pages = _cleanable_pages()
    for rel in sorted({r.replace(os.sep, "/") for r in WRITTEN}):
        path = os.path.join(ROOT, rel)
        html = open(path, encoding="utf-8").read()
        m = _BASE_RE.search(html)
        base = m.group(1) if m else "/" + rel
        if base.startswith(BIZ["domain"]):
            base = base[len(BIZ["domain"]):] or "/"
        base_dir = base if base.endswith("/") else posixpath.dirname(base) + "/"
        def href(mo):
            attr, q, stem, tail = mo.groups()
            if re.match(r"[a-z][a-z0-9+.-]*:|//", stem, re.I):
                if not stem.startswith(BIZ["domain"]):
                    return mo.group(0)
                target = stem[len(BIZ["domain"]):] + ".html"
            elif stem.startswith("/"):
                target = stem + ".html"
            else:
                target = posixpath.normpath(posixpath.join(base_dir, stem + ".html"))
            if target.lstrip("/") not in pages:
                return mo.group(0)
            if stem == "index" or stem.endswith("/index"):
                new = stem[:-len("index")] or "./"
            else:
                new = stem
            return f"{attr}{q}{new}{tail}{q}"
        html = _HREF_RE.sub(href, html)
        html = _ABS_RE.sub(lambda mo: BIZ["domain"] + _clean_path(mo.group(1)), html)
        if rel != "instagram-callback.html":
            own = "/" + rel
            clean = _clean_path(own)
            js = _CLEAN_JS % (json.dumps(own if clean != own else ""), json.dumps(clean))
            cm = _CHARSET_RE.search(html)
            if cm:
                html = html[:cm.end()] + js + html[cm.end():]
            else:
                html = re.sub(r"<head(\s[^>]*)?>", lambda h: h.group(0) + js, html, count=1)
        with open(path, "w", encoding="utf-8") as f:
            f.write(html)

def build_redirects():
    # A Wix rule whose target page has since been replaced points straight at
    # the replacement, so visitors and Google never go through two hops.
    replaced = {f"/areas/{slug}.html": "/" + city_page_path(c) for slug, c in REPLACED_AREAS.items()}
    removed = {"/" + rel: dst for rel, dst in REMOVED_PAGES.items()}
    resolve = lambda dst: removed.get(dst, replaced.get(dst, dst))
    wix = [(src, resolve(dst)) for src, dst in WIX_REDIRECTS]
    area_rules = sorted(replaced.items())
    removed_rules = list(removed.items())
    for src, dst in wix + area_rules + removed_rules:
        path = dst.split("#")[0]
        rel = path.strip("/")
        if not rel or path.endswith("/"):
            rel = os.path.join(rel, "index.html")   # "/" is the home page itself
        if not os.path.isfile(os.path.join(ROOT, rel)):
            raise SystemExit(f"_redirects: destination {dst} for {src} does not exist")
        if os.path.exists(os.path.join(ROOT, src.strip("/"))):
            raise SystemExit(f"_redirects: forced rule {src} would hide a real file")
    # Redirect straight to the clean address (clean_urls()). A rule whose
    # source IS the clean address (/about) would loop, so it is dropped: the
    # page rewrite below serves that address.
    clean_dst = lambda d: _clean_path(d.split("#")[0]) + (("#" + d.split("#", 1)[1]) if "#" in d else "")
    wix = [(src, clean_dst(dst)) for src, dst in wix if src != _clean_path(dst.split("#")[0])]
    area_rules = [(src, clean_dst(dst)) for src, dst in area_rules]
    removed_rules = [(src, clean_dst(dst)) for src, dst in removed_rules]
    width = max(len(s) for s, _ in wix + area_rules + removed_rules) + 2
    lines = ["# Permanent redirects for the old Wix site's URLs (served by Netlify).",
             "# Forced rules, these exact paths were verified from the old Wix sitemap.",
             ""]
    lines += [f"{src:<{width}}{dst}  301!" for src, dst in wix]
    if area_rules:
        lines += ["",
                  "# Town pages replaced by their window-cleaning city page (build/city_pages.py).",
                  *[f"{src:<{width}}{dst}  301!" for src, dst in area_rules]]
    lines += ["",
              "# Retired pages: services no longer offered, or folded into another page",
              "# (REMOVED_PAGES in build/build.py).",
              *[f"{src:<{width}}{dst}  301!" for src, dst in removed_rules]]
    # Referral short links: the code the office texts to a referred friend
    # (/r/BARTA-7K3XQ). A 200 rewrite, not a redirect, so the short URL stays
    # in the address bar.
    lines += ["",
              "# Referral program (docs/REFERRAL-PROGRAM.md): the clean address the",
              "# owner texts customers, and the short links texted to referred friends.",
              "/referral                  /referral.html  200",
              # A referred friend lands straight on the ordinary quote form
              # with their code as the promo code: one form, one funnel, and
              # leads arrive in the shape the office already works. Kept as a
              # rewrite so the pretty /r/CODE stays in the address bar (which
              # means the query string never reaches the browser, so main.js
              # reads the code back out of the path).
              "/r/:code                   /get-quote.html?promo=:code  200",
              "",
              "# Holiday Lights Giveaway (docs/GIVEAWAY.md): the entry page, every",
              "# entrant's share link (giveaway.js reads the code back out of the",
              "# path), and the official rules.",
              "/giveaway/rules            /giveaway-rules.html  200",
              "/giveaway                  /giveaway.html  200",
              "/g/:code                   /giveaway.html  200",
              "# Short link for texts (a Rotor text can't carry each person's own",
              "# link): opens the page at \"Already entered?\" (giveaway.js).",
              "/mylink                    /giveaway.html  200",
              "",
              "# What to expect on service day: the video page the visit-scheduled",
              "# text links to (build_expect).",
              "/expect                    /expect.html  200",
              "",
              "# Christmas lights, straight into the quote form (main.js opens the",
              "# modal when ?quote is present). A short address for sharing by hand;",
              "# ads should link to the full URL so their tracking parameters survive.",
              "/christmas-quote           /services/christmas-light-installation?quote=1  301"]
    # Clean addresses (clean_urls()): every page is linked as /about, not
    # /about.html, so each gets a rewrite that serves its .html file there.
    # Forced (200!) so nothing at Netlify's end can shadow it, which is safe
    # because no clean address is a real file (checked here); /blog is a
    # folder of posts with no index page, and must still serve blog.html.
    # Folder pages (/window-cleaning-delano-mn/) are served natively.
    taken = {ln.split()[0] for ln in lines if ln.startswith("/")}
    rewrites = []
    for rel in sorted(_cleanable_pages()):
        clean = _clean_path("/" + rel)
        if clean.endswith("/") or clean in taken:
            continue
        if os.path.isfile(os.path.join(ROOT, clean.strip("/"))):
            raise SystemExit(f"_redirects: clean address {clean} is a real file")
        rewrites.append(f"{clean:<{width}}/{rel}  200!")
    lines += ["",
              "# Clean page addresses: /about serves about.html (build_redirects).",
              *rewrites]
    write_asset("_redirects", "\n".join(lines) + "\n")

# ===========================================================================
# MAIN
# ===========================================================================
def _asset_version():
    """Short hash of the CSS+JS so their URLs change whenever they do."""
    import hashlib
    h = hashlib.md5()
    for rel in ("assets/css/styles.css", "assets/js/main.js",
                "assets/css/referral.css", "assets/js/referral.js",
                "assets/css/referral-admin.css", "assets/js/referral-admin.js",
                "assets/css/giveaway.css", "assets/js/giveaway.js",
                "assets/css/giveaway-admin.css", "assets/js/giveaway-admin.js"):
        try:
            with open(os.path.join(ROOT, rel), "rb") as f:
                h.update(f.read())
        except FileNotFoundError:
            pass
    return h.hexdigest()[:8]

# Source -> minified pairs. styles/main ship on every page; the referral
# files only on the referral program pages (docs/REFERRAL-PROGRAM.md).
MINIFY_PAIRS = [
    ("assets/css/styles.css",         "assets/css/styles.min.css"),
    ("assets/js/main.js",             "assets/js/main.min.js"),
    ("assets/css/referral.css",       "assets/css/referral.min.css"),
    ("assets/js/referral.js",         "assets/js/referral.min.js"),
    ("assets/css/referral-admin.css", "assets/css/referral-admin.min.css"),
    ("assets/js/referral-admin.js",   "assets/js/referral-admin.min.js"),
    ("assets/css/giveaway.css",       "assets/css/giveaway.min.css"),
    ("assets/js/giveaway.js",         "assets/js/giveaway.min.js"),
    ("assets/css/giveaway-admin.css", "assets/css/giveaway-admin.min.css"),
    ("assets/js/giveaway-admin.js",   "assets/js/giveaway-admin.min.js"),
]

def minify_assets():
    """Produce the minified *.min.css / *.min.js files for production (via
    clean-css-cli / terser, fetched on demand with npx). Falls back to a
    plain copy of the source file if Node/npx isn't available, so the build
    never fails just because minifiers couldn't run. A missing source file
    is skipped (its page isn't built either)."""
    import subprocess, shutil
    for src_rel, out_rel in MINIFY_PAIRS:
        src = os.path.join(ROOT, src_rel)
        out = os.path.join(ROOT, out_rel)
        if not os.path.exists(src):
            continue
        if src_rel.endswith(".css"):
            cmd = ["npx", "--yes", "clean-css-cli", "-o", out, src]
        else:
            cmd = ["npx", "--yes", "terser", src, "-c", "-m", "-o", out]
        try:
            subprocess.run(cmd, check=True, capture_output=True, timeout=90)
        except Exception as e:
            if src_rel.endswith(".css"):
                print(f"  ({os.path.basename(src_rel)}: clean-css unavailable, using the built-in CSS compactor)")
                with open(src, encoding="utf-8") as f:
                    css = f.read()
                with open(out, "w", encoding="utf-8") as f:
                    f.write(_compact_css(css))
                continue
            print(f"  ({os.path.basename(src_rel)} minify skipped: {e}; using unminified copy)")
            shutil.copyfile(src, out)

def _compact_css(css):
    """Fallback when clean-css can't be fetched: drop comments and squeeze
    whitespace, nothing cleverer. Strings are left exactly as they are."""
    out, i, n = [], 0, len(css)
    while i < n:
        ch = css[i]
        if ch in "\"'":
            j = i + 1
            while j < n and css[j] != ch:
                j += 2 if css[j] == "\\" else 1
            out.append(css[i:j + 1]); i = j + 1
        elif css.startswith("/*", i):
            j = css.find("*/", i + 2)
            i = n if j < 0 else j + 2
        elif ch.isspace():
            j = i
            while j < n and css[j].isspace():
                j += 1
            out.append(" "); i = j
        else:
            out.append(ch); i += 1
    text = "".join(out)
    # Spaces next to braces and semicolons never matter.
    text = re.sub(r"\s*([{};])\s*", r"\1", text)
    return text.replace(";}", "}").strip() + "\n"

# ---------------------------------------------------------------------------
# Critical CSS for the homepage. styles.min.css is loaded non-blocking on the
# home page (media="print" swap, same pattern as the Fontshare sheet), so
# every rule the first viewport needs must be inlined in <head> or the header
# and hero would flash unstyled. The subset is extracted from styles.min.css
# at build time (never hand-copied) so it can't drift from the real
# stylesheet, and it must cover not just what's *visible* above the fold but
# also what's hidden there by CSS (mobile drawer, desktop dropdown panels,
# the sticky call bar, html.js .reveal) — losing a display:none is a worse
# flash than losing a color.
_CRITICAL_CLASSES = {
    "skip", "nav-wrap", "nav", "brand", "brand-logo", "nav-links", "nav-phone",
    "nav-item", "nav-trigger", "nav-menu", "nav-menu-simple", "nav-cta",
    "nav-toggle", "btn", "btn-lg", "btn-ghost", "btn-block",
    "drawer", "drawer-scrim", "drawer-panel", "drawer-head", "drawer-close",
    "drawer-nav", "drawer-group", "drawer-foot",
    "hero", "hero-photo-full", "hero-bg-img", "hero-overlay", "hero-content",
    "hero-actions", "container", "reveal",
    "google-badge", "google-badge--bare", "stars", "gb-g", "gb-text", "lead",
    "sticky-cta", "gw-ribbon", "gw-ribbon-dot", "gw-ribbon-long", "gw-ribbon-short",
    "gw-ribbon-time", "gw-ribbon-cta", "sr-only", "hero-actions--home",
}
_CRITICAL_ELEMENTS = {
    "html", "body", "main", "header", "nav", "ul", "ol", "li", "a", "img",
    "picture", "svg", "button", "h1", "h2", "h3", "p", "em", "strong",
    "details", "summary",
}

def _split_top(css, sep=","):
    """Split on sep at nesting depth 0 (ignores separators inside (), [], quotes)."""
    parts, buf, depth = [], [], 0
    quote = None
    for ch in css:
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = None
            continue
        if ch in "\"'":
            quote = ch
        elif ch in "([":
            depth += 1
        elif ch in ")]":
            depth = max(0, depth - 1)
        elif ch == sep and depth == 0:
            parts.append("".join(buf)); buf = []
            continue
        buf.append(ch)
    if buf:
        parts.append("".join(buf))
    return parts

def _selector_is_critical(sel):
    sel = sel.strip()
    if not sel:
        return False
    if sel == "*" or sel == ":root":
        return True
    for m in re.finditer(r"\.([A-Za-z0-9_-]+)", sel):
        if m.group(1) in _CRITICAL_CLASSES:
            return True
    # No critical class: keep only pure element selectors (resets like
    # `img,svg{...}` or `h1{...}`) whose every element name is critical.
    if re.search(r"[.#\[]", sel):
        return False
    stripped = re.sub(r"::?[A-Za-z-]+(\([^)]*\))?", "", sel)
    elems = re.findall(r"[A-Za-z][A-Za-z0-9-]*", stripped)
    return bool(elems) and all(e in _CRITICAL_ELEMENTS for e in elems)

def _iter_rules(css):
    """Yield (prelude, body) for each top-level `prelude{body}` block."""
    depth, start_body, prelude_start = 0, 0, 0
    prelude = ""
    for i, ch in enumerate(css):
        if ch == "{":
            if depth == 0:
                prelude = css[prelude_start:i]
                start_body = i + 1
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                yield prelude.strip(), css[start_body:i]
                prelude_start = i + 1

def _filter_css(css):
    out = []
    for prelude, body in _iter_rules(css):
        if prelude.startswith("@media") or prelude.startswith("@supports"):
            inner = _filter_css(body)
            if inner:
                out.append(f"{prelude}{{{inner}}}")
        elif prelude.startswith("@"):
            continue  # @keyframes/@font-face: animation polish, not first paint
        else:
            kept = [s.strip() for s in _split_top(prelude) if _selector_is_critical(s)]
            if kept:
                out.append(f"{','.join(kept)}{{{body}}}")
    return "".join(out)

def extract_critical_css():
    path = os.path.join(ROOT, "assets/css/styles.min.css")
    try:
        with open(path, encoding="utf-8") as f:
            css = f.read()
    except FileNotFoundError:
        return ""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    return _filter_css(css)

def generate_webp_versions():
    """Generate a .webp sibling for every real photo (assets/img/*.jpg), used
    by components.picture() as the modern-format <picture> source. Skips any
    jpg whose webp is already newer (fast no-op on repeat builds)."""
    import glob
    try:
        from PIL import Image
    except ImportError:
        print("  (Pillow not available, skipping WebP generation)")
        return
    import re
    # Any -<N>w.jpg is a generated derivative (source photos never carry the
    # suffix). The old list named only 640/1200/1920, so tiers outside it
    # (2560/3200, the card tiers, 480/828/960/1600) had their spec-quality
    # webp silently overwritten a build later with a q80 re-encode of the
    # derivative JPEG — the double-lossy pass described below.
    # The -og.jpg share cards are derived too, and only ever served as JPEG.
    _is_derived = lambda p: re.search(r"-(\d+w|og)\.jpg$", p)
    insta_jpgs = [p for p in glob.glob(os.path.join(ROOT, "assets/img/instagram/*.jpg")) if not _is_derived(p)]
    # Must exclude the same -640w/-1200w/-1920w derivatives here too, those
    # are generate_hero_variants()'s output, re-encoded from the true
    # original at a deliberately chosen quality. Without this filter, this
    # glob picks them up as if they were source photos and overwrites their
    # already-correct .webp sibling by re-compressing the *already-resized*
    # jpg at this function's flat quality=80, compounding two lossy passes
    # into one, and permanently masking the mistake because the resulting
    # fresh mtime then makes generate_hero_variants() skip it as "up to date".
    jpgs = [p for p in glob.glob(os.path.join(ROOT, "assets/img/*.jpg")) if not _is_derived(p)] + insta_jpgs
    for jpg in jpgs:
        webp = jpg.rsplit(".", 1)[0] + ".webp"
        if os.path.exists(webp) and os.path.getmtime(webp) >= os.path.getmtime(jpg):
            continue
        try:
            Image.open(jpg).convert("RGB").save(webp, "WEBP", quality=80, method=6)
        except Exception as e:
            print(f"  (webp skipped for {os.path.basename(jpg)}: {e})")

# (max_width, format, quality), never upscales: target_width = min(max_width,
# source_width), so a variant wider than its source is just the source
# re-encoded at that quality, not stretched. Every current hero/service photo
# is a ~1100-1126px-wide portrait phone photo, meaning the 1200w tier already
# sits at native resolution, there's no higher-resolution tier to add for
# these, so the previous q40/q50 settings were pure compression artifacts,
# visible as fuzziness on the large full-bleed hero display. Raised quality
# substantially (owner explicitly prioritized sharpness over the extra file
# size) while still compressing meaningfully vs. the untouched original.
_HERO_VARIANT_SPECS = [(1200, "webp", 72), (1200, "jpg", 78), (640, "webp", 72), (640, "jpg", 78)]

# Extra large-desktop/high-DPI tier for the homepage van hero specifically , 
# its source is exactly 1920px wide (no higher-res original exists), so this
# never upscales; it's a straight re-encode at a higher quality than the
# 1200w tier so the full-bleed hero stays sharp on large/retina screens
# instead of the browser stretching the 1200w file to fill the viewport.
_HERO_1920_SPECS = [(1920, "webp", 75), (1920, "jpg", 82)]
# Both of these render full-bleed edge to edge, and both have sources wider
# than 1920 (or exactly 1920), so this tier is always a real downscale, it
# never upscales. GALLERY_HERO is the Gallery page's photo header.
_HERO_1920_PATHS = {"assets/img/hero-home.jpg", GALLERY_HERO}
# City service pages (build/city_pages.py) use the same full-bleed hero as a
# service page, so their photos get the same 1920w tier and quality.
_HERO_1920_PATHS |= {c["hero"] for c in LIVE_CITY_PAGES}
# The Christmas page's header is a 4000px professional night shot: a 1920w
# tier keeps it sharp on a desktop instead of upscaling the 1200w file.
_HERO_1920_PATHS |= {s["image"] for s in SERVICES if s["slug"] == "christmas-light-installation"}

# The homepage hero is the single most-seen photo on the site, so it gets its
# own top tier instead of the shared specs: every width encoded at the same
# high quality as the service heroes, plus a 2560w cap for phones and retina
# laptops (the hero's sizes attribute declares its true cover-scaled width,
# so those screens actually request the big file).
_HERO_TOP_Q_PATH = "assets/img/hero-home-main.jpg"
_HERO_TOP_Q_SPECS = [(3200, "webp", 84), (3200, "jpg", 93),
                     (2560, "webp", 84), (2560, "jpg", 92), (1920, "webp", 88), (1920, "jpg", 92),
                     (1600, "webp", 88), (1600, "jpg", 92),
                     (1200, "webp", 88), (1200, "jpg", 92),
                     (960, "webp", 86), (960, "jpg", 90),
                     (828, "webp", 86), (828, "jpg", 90),
                     (640, "webp", 86), (640, "jpg", 90),
                     (480, "webp", 86), (480, "jpg", 90)]

# The photo of Alex and Jacob is shown up to 880 CSS px wide (about 1760
# device px on a retina screen), and faces are where heavy compression shows
# first, so it gets its own ladder at the homepage hero's quality instead of
# the shared q72/q78 specs. The source is 3874px wide, so every tier is a
# real downscale.
_TEAM_PHOTO_SPECS = [(2560, "webp", 88), (2560, "jpg", 92),
                     (1920, "webp", 88), (1920, "jpg", 92),
                     (1600, "webp", 88), (1600, "jpg", 92),
                     (1200, "webp", 88), (1200, "jpg", 92),
                     (960, "webp", 86), (960, "jpg", 90),
                     (640, "webp", 86), (640, "jpg", 90)]

# The "Best of Delano Area 2026" graphic is lettering as much as photo, and
# lettering is where compression shows first, so it gets the same high
# quality as the team photo. Full-resolution colour (4:4:4) is what keeps the
# red and gold text's edges clean, and browsers actually receive it from the
# AVIF ladder (_AWARD_AVIF_WIDTHS, picked ahead of WebP). Lossy WebP always
# halves colour resolution, so these WebPs are the fallback for browsers
# without AVIF, and the 4:4:4 JPEGs for those with neither. It displays at
# most 440 CSS px wide, so 960w covers a retina laptop and 1200w a 3x phone.
_AWARD_SPECS = [(1600, "webp", 88), (1600, "jpg", 92),
                (1200, "webp", 88), (1200, "jpg", 92),
                (960, "webp", 88), (960, "jpg", 92),
                (640, "webp", 88), (640, "jpg", 92),
                (480, "webp", 88), (480, "jpg", 92)]

# Service photos double as homepage grid cards, which render far smaller than
# the 640w tier (a phone's two-column card is ~350 device px wide, a featured
# card ~720). These tiers exist for those card renders, at the default
# quality rather than the service-hero tier, a small card never reveals the
# compression a full-bleed hero would. picture() discovers them from disk.
_CARD_TIER_SPECS = [(400, "webp", 75), (400, "jpg", 78), (760, "webp", 74), (760, "jpg", 80)]

# Full-bleed heroes whose source is wider than the 1200w tier but narrower
# than 1920, they get one extra derivative at their exact native width so
# a desktop stops stretching the 1200w file. Every other service hero has a
# 4000px+ source, where the fixed tiers above already cover the range.
_HERO_NATIVE_PATHS = {"assets/img/xmas-lights-stone-home.jpg"}

# Every individual service page's hero photo gets this higher-quality tier , 
# it's the single largest, most-scrutinized image on that page (the proof
# the crew actually does the work), and each page only loads its own one
# hero, so the extra weight never compounds the way it would on a page
# showing many photos at once (gallery, Instagram feed). Those stay on the
# lighter default tier above on purpose. Originally added just for the
# Christmas Lights night shot, whose deep shadows and small bright bulbs
# are exactly the content JPEG/WebP compress worst, kept as the top tier
# and extended to every service hero at the owner's request.
_HERO_HIGH_Q_SPECS = [(1200, "webp", 88), (1200, "jpg", 92), (640, "webp", 84), (640, "jpg", 88)]
_HERO_HIGH_Q_PATHS = {s["image"] for s in SERVICES if s.get("image")}
_HERO_HIGH_Q_PATHS |= {c["hero"] for c in LIVE_CITY_PAGES}
# Process-slider steps 3 and 4 (owner found them fuzzy on phones, Oct 2026):
# crops cut to the slot's own ~1.12:1 shape, encoded at hero quality.
_HERO_HIGH_Q_PATHS |= {PROCESS_SQUEEGEE_IMG, PROCESS_DETAIL_IMG}
# Homepage service cards that name their own photo (HOME_SERVICES "img"),
# so they get the small card tiers too.
_HERO_HIGH_Q_PATHS |= {it["img"] for it in HOME_SERVICES if it.get("img")}

def generate_hero_variants():
    """Responsive, capped-size derivatives of every hero, process-slider, and
    before/after photo (assets/img/<stem>-{640,1200}w.{webp,jpg}), used via
    srcset so a phone downloads the small file and a desktop downloads the
    mid-size one, never the full multi-hundred-KB original. Source JPGs are
    never modified or replaced; these are new sibling files, skipped once
    already up to date."""
    try:
        from PIL import Image
    except ImportError:
        print("  (Pillow not available, skipping responsive image variant generation)")
        return
    hero_paths = {"assets/img/hero-home.jpg", "assets/img/hero-home-main.jpg",
                  "assets/img/svc-mop-window.jpg", "assets/img/svc-detail-frame.jpg",
                  "assets/img/svc-cta-squeegee.jpg"}
    for s in SERVICES:
        hero_paths.add(s.get("image") or "assets/img/hero-home.jpg")
    # Every curated real photo (IMAGE_ALT is the roster) gets derivatives too,
    # so a new gallery photo serves a right-sized file instead of its
    # multi-thousand-pixel original.
    hero_paths.update(k for k in IMAGE_ALT if k.lower().endswith((".jpg", ".jpeg")))
    # The Christmas page's photo set, kept out of IMAGE_ALT (see sitedata).
    hero_paths.update(XMAS_PHOTO_ALT)
    hero_paths.add(AWARD["image"])
    hero_paths.update({PROCESS_SQUEEGEE_IMG, PROCESS_DETAIL_IMG})
    # City pages' "Jobs we've done" photos (kept out of IMAGE_ALT, which also
    # feeds the Gallery page).
    hero_paths.update(j["photo"] for c in LIVE_CITY_PAGES for j in c.get("jobs") or [])
    hero_paths.update(c["hero"] for c in LIVE_CITY_PAGES)
    for name in ("window", "siding", "gutter"):
        hero_paths.add(f"assets/img/ba-{name}-before.jpg")
        hero_paths.add(f"assets/img/ba-{name}-after.jpg")
    # Instagram-synced photos land as full-size originals (often 1-2MB each,
    # unresized), the Gallery page shows every one of them at once, so
    # without responsive variants that's dozens of megabytes on one page.
    # Excludes already-generated siblings ("-640w", "-1200w", and the "-400w",
    # "-760w" and "-og" tiers a town-page hero also gets) from the glob,
    # otherwise a second build run treats last run's output as new source
    # images and resizes them again into "-640w-640w.jpg"-style junk.
    import glob as _glob, re as _re
    for p in _glob.glob(os.path.join(ROOT, "assets/img/instagram/*.jpg")):
        if _re.search(r"-(\d+w|og)\.jpg$", p):
            continue
        hero_paths.add(os.path.relpath(p, ROOT).replace(os.sep, "/"))
    for rel in sorted(hero_paths):
        src = os.path.join(ROOT, rel)
        if not os.path.exists(src):
            continue
        stem = rel.rsplit(".", 1)[0]
        src_mtime = os.path.getmtime(src)
        base = None
        if rel == _HERO_TOP_Q_PATH:
            specs = list(_HERO_TOP_Q_SPECS)
        elif rel == TEAM_PHOTO:
            specs = list(_TEAM_PHOTO_SPECS)
        elif rel == AWARD["image"]:
            specs = list(_AWARD_SPECS)
        else:
            base_specs = _HERO_HIGH_Q_SPECS if rel in _HERO_HIGH_Q_PATHS else _HERO_VARIANT_SPECS
            specs = base_specs + (_HERO_1920_SPECS if rel in _HERO_1920_PATHS else [])
            if rel in _HERO_HIGH_Q_PATHS:
                specs = specs + _CARD_TIER_SPECS
        # A full-bleed hero is object-fit:cover, so on a 1440x900 window it is
        # scaled to ~1600px wide, above the 1200w tier. Sources with real
        # pixels between 1200 and 1920 get one extra tier at their exact
        # native width rather than letting the browser upscale the 1200w file.
        # The true width goes in the filename, so the srcset descriptor never
        # over-claims (the resizer clamps to the source and never upscales).
        if rel in _HERO_NATIVE_PATHS:
            nat_w = _img_size(rel)[0]
            if 1200 < nat_w < 1920:
                # No downscale happens at native width, so this is a straight
                # re-encode, quality set high because it is the page's LCP
                # image and a sub-1920 source is small enough to afford it.
                specs = specs + [(nat_w, "webp", 90), (nat_w, "jpg", 93)]
        for max_w, fmt, quality in specs:
            out_rel = f"{stem}-{max_w}w.{fmt}"
            out_path = os.path.join(ROOT, out_rel)
            if os.path.exists(out_path) and os.path.getmtime(out_path) >= src_mtime:
                continue
            try:
                if base is None:
                    base = Image.open(src).convert("RGB")
                w, h = base.size
                target_w = min(max_w, w)
                img = base.resize((target_w, round(h * target_w / w)), Image.LANCZOS) if target_w < w else base
                save_fmt = "WEBP" if fmt == "webp" else "JPEG"
                kwargs = {"quality": quality, "optimize": True}
                if fmt == "webp":
                    kwargs["method"] = 6
                elif rel == AWARD["image"]:
                    kwargs["subsampling"] = 0
                img.save(out_path, save_fmt, **kwargs)
            except Exception as e:
                print(f"  (hero variant skipped for {out_rel}: {e})")

    # The nav logo renders at ~150 CSS px, so the 765px source is oversized
    # even on high-DPR screens. A 320px derivative (alpha preserved) serves
    # the header and drawer via srcset; the original stays untouched for the
    # schema logo and as the srcset's large candidate.
    logo_src = os.path.join(ROOT, "assets/img/logo-bww.png")
    logo_out = os.path.join(ROOT, "assets/img/logo-bww-320w.png")
    if os.path.exists(logo_src) and (
            not os.path.exists(logo_out) or os.path.getmtime(logo_out) < os.path.getmtime(logo_src)):
        try:
            img = Image.open(logo_src).convert("RGBA")
            lw, lh = img.size
            small = img.resize((320, round(lh * 320 / lw)), Image.LANCZOS)
            # The mark is only a few flat colors plus antialiasing, so a
            # 256-color palette PNG (alpha kept) is a fraction of the
            # full-color encode with no visible difference at logo size.
            small = small.quantize(256, method=Image.Quantize.FASTOCTREE)
            small.save(logo_out, "PNG", optimize=True)
        except Exception as e:
            print(f"  (logo variant skipped: {e})")

    # The Christmas logos (the owner's designs), shown only on the Christmas
    # Light Installation page: the header and phone menu use the snow-capped
    # version (lights on the slashes, snow on every top edge), the dark footer
    # the white-lettered lights version (snow would vanish on white letters).
    # Both are cropped from the owner's 2000px uploads at the regular logo's
    # scale: 765 wide, 207 tall for the lights version, 220 for the snowy one
    # (the snow sits above the lettering). Kept full color: a 256-color
    # palette flattens the soft glow under each bulb, and the full-color 320w
    # is still only ~20 KB. 480w covers a 3x phone's nav.
    for name in ("logo-bww-xmas-snow", "logo-bww-xmas-white"):
        src = os.path.join(ROOT, f"assets/img/{name}.png")
        if not os.path.exists(src):
            continue
        for w in (320, 480):
            out = os.path.join(ROOT, f"assets/img/{name}-{w}w.png")
            if os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(src):
                continue
            try:
                img = Image.open(src).convert("RGBA")
                lw, lh = img.size
                img.resize((w, round(lh * w / lw)), Image.LANCZOS).save(out, "PNG", optimize=True)
            except Exception as e:
                print(f"  (logo variant skipped for {name}-{w}w: {e})")

OG_W, OG_H = 1200, 630

# The six service-card photos Lighthouse flags for compression on the
# homepage grid get an AVIF ladder alongside webp/jpg. AVIF at these
# qualities measured 25-40% smaller than the equivalent single-pass webp and
# was visually indistinguishable at displayed size (checked on the screen
# mesh lettering, solar panel grid, siding/window lines, and jacket logo).
# All tiers are cut from the full-resolution original, never from an
# already-compressed derivative. picture() only emits AVIF for stems that
# have these files, so nothing else changes delivery.
_AVIF_CARD_STEMS = [
    "svc-exterior-window-cleaning", "svc-interior-window-cleaning",
    "svc-screen-cleaning-services", "svc-solar-panel-cleaning",
    "svc-commercial-cleaning", "xmas-lights-stone-home", "giveaway-white-gables",
]
_AVIF_CARD_WIDTHS = [(400, 55), (640, 60), (760, 60), (1200, 60)]
# Per-file quality overrides where the default still drew a PageSpeed
# compression flag AND a lower setting survived the visual check at
# displayed size. Anything not listed keeps the default above.
_AVIF_Q_OVERRIDES = {("svc-exterior-window-cleaning", 760): 55}

# The homepage hero's AVIF ladder mirrors its webp/jpg widths exactly, so
# the browser's rung choice (1200w on the PageSpeed profile, 1600w on
# high-density phones) is unchanged — only the transferred format. Encoded
# at the encoder's slowest effort (speed 0, see generate_avif_versions);
# q58 (and q60 for the 1600w high-density rung) were verified against the
# previous q65/speed-4 encodes in-page at 1.75x and 2.625x device scale on
# the technician's face, hair, shirt logo, window edges, and background
# leaves: indistinguishable, ~20% smaller (1200w lands at ~48 KiB).
_AVIF_HERO_STEM = "hero-home-main"
_AVIF_HERO_WIDTHS = [(480, 58), (640, 58), (828, 58), (960, 58),
                     (1200, 58), (1600, 60), (1920, 58), (2560, 58), (3200, 58)]

# The award graphic's AVIF ladder, at 4:4:4 (Pillow's AVIF default is
# 4:2:0, which would blur the coloured lettering just as WebP does). q80
# lands within a few KB of the q88 WebP at every width.
_AWARD_AVIF_WIDTHS = [(480, 80), (640, 80), (960, 80), (1200, 80), (1600, 80)]

# Team portraits: served as a bare full-size JPEG before (115 KB for a
# 422px-wide box). Faces get a small quality margin (webp 82 / avif 65 —
# verified indistinguishable from the JPEG original side by side). The 700w
# tier IS the source's native width; high-DPR phones display ~970 device px,
# so they were upscaling before and still are — no new pixels exist.
_TEAM_TIER_SOURCES = ["assets/img/team-alex.jpg", "assets/img/team-jacob.jpg"]
_TEAM_TIER_SPECS = [(480, "webp", 82), (480, "avif", 65),
                    (700, "webp", 82), (700, "avif", 65)]

def generate_cta_wide_variants():
    """A 1600w WebP+JPEG pair for each photo in the closing call-to-action's
    rotation. The band is up to 1180 CSS px across, so the shared 1200w tier
    is exactly 1x and visibly soft on a retina screen; components._cta_background
    serves these through image-set() with the 1200w JPEG as the fallback.
    Cut from the full-resolution original, never from a derivative."""
    try:
        from PIL import Image
    except ImportError:
        print("  (Pillow not available, skipping CTA banner variants)")
        return
    made = 0
    images = [p["image"] for p in CTA_PHOTOS] + [p["image"] for p in CTA_PINNED_PHOTOS.values()]
    for image in dict.fromkeys(images):
        src = os.path.join(ROOT, image)
        if not os.path.exists(src):
            print(f"  (CTA photo missing: {image})")
            continue
        stem = image.rsplit(".", 1)[0]
        for ext, kwargs in (("jpg", {"quality": 80, "optimize": True, "progressive": True}),
                            ("webp", {"quality": 78, "method": 6})):
            out = os.path.join(ROOT, f"{stem}-1600w.{ext}")
            if os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(src):
                continue
            with Image.open(src) as im:
                im = im.convert("RGB")
                if im.width > 1600:
                    im = im.resize((1600, round(im.height * 1600 / im.width)), Image.LANCZOS)
                im.save(out, **kwargs)
            made += 1
    if made:
        print(f"  CTA banner variants: {made} file(s)")


# The October 2026 shoot (assets/img/fall-*.jpg) is used all over the site
# (owner's request), so every width already cut for it (the 400-1920w
# ladder and the 1600w banner tier) gets an AVIF twin, cut from the
# full-resolution original. Same quality as the service-card ladder above.
_SHOOT_AVIF_Q = 60

def _shoot_avif_jobs():
    import glob as _g, re as _re
    jobs = []
    for src in sorted(_g.glob(os.path.join(ROOT, "assets/img/fall-*.jpg"))):
        if _re.search(r"-(\d+w|og)\.jpg$", src):
            continue
        stem = src[:-4]
        rel = os.path.relpath(src, ROOT)
        for tier in sorted(_g.glob(stem + "-*w.jpg")):
            m = _re.fullmatch(_re.escape(stem) + r"-(\d+)w\.jpg", tier)
            if m:
                jobs.append((rel, int(m.group(1)), "avif", _SHOOT_AVIF_Q))
    return jobs

def generate_avif_versions():
    try:
        from PIL import Image
    except ImportError:
        print("  (Pillow not available, skipping AVIF generation)")
        return
    made = 0
    jobs = [(f"assets/img/{stem}.jpg", wd, "avif",
             _AVIF_Q_OVERRIDES.get((stem, wd), q))
            for stem in _AVIF_CARD_STEMS for wd, q in _AVIF_CARD_WIDTHS]
    jobs += [(f"assets/img/{_AVIF_HERO_STEM}.jpg", wd, "avif", q)
             for wd, q in _AVIF_HERO_WIDTHS]
    jobs += [(src, wd, fmt, q) for src in _TEAM_TIER_SOURCES
             for wd, fmt, q in _TEAM_TIER_SPECS]
    jobs += [(AWARD["image"], wd, "avif", q) for wd, q in _AWARD_AVIF_WIDTHS]
    jobs += _shoot_avif_jobs()
    for rel, wd, fmt, q in jobs:
        src_path = os.path.join(ROOT, rel)
        if not os.path.exists(src_path):
            print(f"  (avif tier skipped, missing source {rel})")
            continue
        out_path = os.path.join(ROOT, f"{rel.rsplit('.', 1)[0]}-{wd}w.{fmt}")
        if os.path.exists(out_path) and os.path.getmtime(out_path) >= os.path.getmtime(src_path):
            continue
        try:
            im = Image.open(src_path).convert("RGB")
            if wd < im.size[0]:
                im = im.resize((wd, round(im.size[1] * wd / im.size[0])), Image.LANCZOS)
            if fmt == "avif":
                # Slowest effort for the hero (its files sit on the LCP
                # critical path, so every KiB counts and encode time is a
                # one-off build cost); the lazy below-fold tiers keep the
                # faster setting. No metadata is carried over — the RGB
                # re-encode writes pixel data only.
                speed = 0 if _AVIF_HERO_STEM in rel else 4
                extra = {"subsampling": "4:4:4"} if rel == AWARD["image"] else {}
                im.save(out_path, "AVIF", quality=q, speed=speed, **extra)
            else:
                im.save(out_path, "WEBP", quality=q, method=6)
            made += 1
        except Exception as e:
            print(f"  (tier skipped for {out_path}: {e})")
    if made:
        print(f"  {made} avif/team tier(s) generated")

def generate_og_images():
    """A 1200x630 share card for every photo used as an og:image.

    The page photos can't be handed to social scrapers as-is: most are phone
    shots in portrait (1125x1500), and X's summary_large_image only accepts
    an aspect between 2:1 and 1:1, outside that the large card degrades to a
    small one or doesn't render. Facebook/LinkedIn accept it but centre-crop
    hard, which decapitates anyone standing in frame. So each source is
    cover-cropped once, at build time, to the 1.91:1 shape every platform
    actually renders, anchored slightly above centre because the subject of
    a job photo (a person, a roofline) sits in the upper half far more often
    than the lower."""
    try:
        from PIL import Image
    except ImportError:
        return
    srcs = {s["image"] for s in SERVICES if s.get("image")}
    srcs |= {"assets/img/hero-home.jpg", "assets/img/hero-home-main.jpg",
             GALLERY_HERO, "assets/img/svc-cta-squeegee.jpg"}
    srcs |= set(_BLOG_PHOTOS.values())
    srcs |= {c["hero"] for c in LIVE_CITY_PAGES}  # city pages share their hero
    # Where to anchor each crop: the photo's IMAGE_FOCAL entry, else the
    # position its page hero uses, else slightly above centre.
    anchors = {}
    for page_img, pos in ([(s["image"], s.get("hero_pos")) for s in SERVICES if s.get("image")]
                          + [(c["hero"], c.get("hero_pos")) for c in LIVE_CITY_PAGES]):
        if pos:
            anchors.setdefault(page_img, pos if " " in pos.strip() else f"50% {pos}")
    for img, slots in IMAGE_FOCAL.items():
        pos = slots.get("og") or slots.get("*") if isinstance(slots, dict) else slots
        if pos:
            anchors[img] = pos
    def _frac(pct, default):
        try:
            return min(1.0, max(0.0, float(pct.strip().rstrip("%")) / 100))
        except ValueError:
            return default
    made = 0
    for rel_path in sorted(srcs):
        src = os.path.join(ROOT, rel_path)
        if not os.path.exists(src):
            continue
        stem = rel_path.rsplit(".", 1)[0]
        out_rel = f"{stem}-og.jpg"
        out_path = os.path.join(ROOT, out_rel)
        ax, ay = 0.5, 0.38                          # bias upward, not dead centre
        if rel_path in anchors:
            px, py = (anchors[rel_path].split() + ["38%"])[:2]
            ax, ay = _frac(px, 0.5), _frac(py, 0.38)
        # A photo with a set anchor is re-cut every build (cheap, and the file
        # is only rewritten if the crop changed), so moving an anchor updates
        # its share card; the rest keep the old up-to-date check.
        if (rel_path not in anchors and os.path.exists(out_path)
                and os.path.getmtime(out_path) >= os.path.getmtime(src)):
            continue
        try:
            im = Image.open(src).convert("RGB")
            w, h = im.size
            scale = max(OG_W / w, OG_H / h)
            im = im.resize((max(OG_W, round(w * scale)), max(OG_H, round(h * scale))), Image.LANCZOS)
            nw, nh = im.size
            left = int((nw - OG_W) * ax)
            top = int((nh - OG_H) * ay)
            import io
            buf = io.BytesIO()
            im.crop((left, top, left + OG_W, top + OG_H)).save(
                buf, "JPEG", quality=84, optimize=True, progressive=True)
            data = buf.getvalue()
            if os.path.exists(out_path) and open(out_path, "rb").read() == data:
                continue
            with open(out_path, "wb") as f:
                f.write(data)
            made += 1
        except Exception as e:
            print(f"  (og image skipped for {out_rel}: {e})")
    if made:
        print(f"  {made} og share image(s) generated")

def main():
    generate_webp_versions()
    generate_hero_variants()
    generate_cta_wide_variants()
    generate_avif_versions()
    generate_og_images()
    minify_assets()
    C.ASSET_VER = _asset_version()
    C.CRITICAL_CSS = extract_critical_css()
    if C.CRITICAL_CSS:
        print(f"  critical css: {len(C.CRITICAL_CSS)} bytes inlined on the homepage")
    remove_retired_pages()
    build_home()
    for s in SERVICES:
        build_service(s)
    build_gallery()
    build_about()
    build_reviews()
    build_faqs()
    build_service_areas()
    for a in PRIMARY_AREAS:
        if a["slug"] in REPLACED_AREAS:
            stale = os.path.join(ROOT, "areas", f"{a['slug']}.html")
            if os.path.exists(stale):
                os.remove(stale)  # generated output; its URL now redirects
            continue
        build_area(a)
    CP.build_all(write, seo_title, _hero_picture_html)
    build_financing()
    build_get_quote()
    build_referral()
    build_referred()
    build_referral_admin()
    build_giveaway()
    build_privacy()
    build_terms()
    build_accessibility()
    build_404()
    build_expect()
    build_instagram_callback()
    build_blog()
    for i, p in enumerate(POSTS):
        build_post(p, i)
    for L in LANDING:
        build_landing(L)
    build_sitemap_page()
    build_images()
    build_meta_files()
    clean_urls()
    print(f"✓ Generated {len(PAGES)} pages + assets.")
    for relpath, slug, pr in PAGES:
        print(f"   {relpath}")

if __name__ == "__main__":
    main()
