"""
Luminary Quotes Data Pipeline
==============================
Converts a quotes CSV into clean, app-ready JSON for the Luminary quotes app.

RECOMMENDED DATASET:
  Quotes-500K (500,000 quotes with author + category tags)
  → Kaggle:      https://www.kaggle.com/datasets/manann/quotes-500k
  → Hugging Face: https://huggingface.co/datasets/jstet/quotes-500k
  → GitHub:      https://github.com/ShivaliGoel/Quotes-500K

  The CSV has 3 columns: Quote, Author, Category
  Download the file and save it as quotes_raw.csv in the same folder as this script.

USAGE:
  pip install pandas tqdm
  python quotes_pipeline.py

OUTPUT:
  quotes.json       — Full cleaned dataset (all quotes, ~20-30MB for 100k)
  quotes_10k.json   — Lighter 10,000 quote sample (good for testing)
  pipeline_report.txt — Stats on what was kept, removed, and why
"""

import pandas as pd
import json
import re
import unicodedata
from collections import Counter
from tqdm import tqdm
import os

# ── CONFIG ──────────────────────────────────────────────────────────────
INPUT_FILE      = "quotes_raw.csv"
OUTPUT_FULL     = "quotes.json"
OUTPUT_SAMPLE   = "quotes_10k.json"
REPORT_FILE     = "pipeline_report.txt"

TARGET_COUNT    = 100_000   # how many quotes to keep in the full output
SAMPLE_COUNT    = 10_000    # how many in the lightweight sample
MIN_LENGTH      = 20        # minimum quote character length
MAX_LENGTH      = 500       # maximum quote character length
MIN_AUTHOR_LEN  = 2         # skip unnamed/blank authors shorter than this

# Color palette for cards (cycles through these)
COLORS = ["gold", "rose", "sage"]

# Tag normalization — maps messy CSV tags to clean app tags
TAG_MAP = {
    "love": "love", "romance": "love", "relationships": "love", "heart": "love",
    "life": "wisdom", "wisdom": "wisdom", "philosophy": "wisdom", "truth": "wisdom",
    "knowledge": "wisdom", "mind": "wisdom",
    "success": "growth", "growth": "growth", "self-improvement": "growth",
    "change": "growth", "learning": "growth", "education": "growth",
    "courage": "courage", "bravery": "courage", "fear": "courage", "strength": "courage",
    "resilience": "resilience", "perseverance": "resilience", "hardship": "resilience",
    "struggle": "resilience", "adversity": "resilience", "hope": "resilience",
    "creativity": "creativity", "art": "creativity", "imagination": "creativity",
    "writing": "creativity", "music": "creativity", "beauty": "creativity",
    "peace": "peace", "mindfulness": "peace", "calm": "peace", "happiness": "peace",
    "joy": "peace", "gratitude": "peace", "spirituality": "peace",
    "friendship": "love", "family": "love", "kindness": "love", "compassion": "love",
    "humor": "creativity", "wit": "creativity", "funny": "creativity",
    "time": "wisdom", "death": "wisdom", "faith": "peace", "god": "peace",
    "nature": "peace", "freedom": "courage", "justice": "courage",
    "leadership": "growth", "work": "growth", "motivation": "growth",
}

VALID_TAGS = {"love", "wisdom", "growth", "courage", "resilience", "creativity", "peace"}


# ── HELPERS ─────────────────────────────────────────────────────────────

def clean_text(text):
    """Normalize unicode, strip quotes/whitespace, fix punctuation."""
    if not isinstance(text, str):
        return ""
    # Normalize unicode
    text = unicodedata.normalize("NFKC", text)
    # Strip surrounding quotes and whitespace
    text = text.strip().strip('"\'""''„‟«»').strip()
    # Collapse multiple spaces
    text = re.sub(r'\s+', ' ', text)
    # Remove html entities
    text = re.sub(r'&[a-z]+;', ' ', text)
    return text.strip()


def clean_author(author):
    """
    Normalize author names, separating out work/source attributions.
    Handles formats like:
      - "Ernest Hemingway, The Old Man and the Sea"
      - "Ernest Hemingway (The Old Man and the Sea)"
      - "from The Alchemist by Paulo Coelho"
      - "Paulo Coelho, The Alchemist (1988)"
      - "by Ernest Hemingway"
      - "ERNEST HEMINGWAY"
    Returns a clean (author, work) tuple.
    """
    if not isinstance(author, str):
        return "Unknown", ""
    author = unicodedata.normalize("NFKC", author).strip()

    # Remove leading "by ", "from ", dashes etc.
    author = re.sub(r'^[-–—~\s]*(by|from)\s+', '', author, flags=re.IGNORECASE).strip()

    work = ""

    # Extract work in parentheses: "Author (Work Title)"
    paren_match = re.search(r'\(([^)]+)\)', author)
    if paren_match:
        work = paren_match.group(1).strip()
        author = author[:paren_match.start()].strip()

    # Extract work after comma if it looks like a title (starts with capital, >3 words OR has The/A/An)
    # e.g. "Ernest Hemingway, The Old Man and the Sea"
    if not work:
        comma_match = re.match(r'^([^,]+),\s*(.+)$', author)
        if comma_match:
            potential_author = comma_match.group(1).strip()
            potential_work   = comma_match.group(2).strip()
            # Heuristic: if potential_author looks like a name (1-4 words, no lowercase articles)
            # and potential_work starts with a capital or article
            author_words = potential_author.split()
            is_name = 1 <= len(author_words) <= 4 and all(
                w[0].isupper() or w.lower() in ('de','van','von','le','la','el','al')
                for w in author_words if w
            )
            work_looks_like_title = (
                potential_work and potential_work[0].isupper() and len(potential_work) > 3
            )
            if is_name and work_looks_like_title:
                author = potential_author
                work   = potential_work

    # Remove trailing punctuation, years, page numbers
    author = re.sub(r'[\s,;:\-]+$', '', author)
    author = re.sub(r'\b(19|20)\d{2}\b', '', author).strip()
    work   = re.sub(r'\b(19|20)\d{2}\b', '', work).strip()
    work   = re.sub(r'^[,;\s]+|[,;\s]+$', '', work)

    # Title-case if all caps
    if author.isupper():
        author = author.title()

    # Final sanity check
    if len(author) < MIN_AUTHOR_LEN or len(author) > 60:
        return "Unknown", work

    return author, work


def normalize_tags(raw_tags):
    """Convert raw CSV tag string to a list of clean app tags."""
    if not isinstance(raw_tags, str) or not raw_tags.strip():
        return ["wisdom"]  # default fallback tag
    # Split on common delimiters
    parts = re.split(r'[,|;/&]+', raw_tags.lower())
    tags = []
    for part in parts:
        part = part.strip().replace("-", " ").replace("_", " ").strip()
        # Try direct match or partial match
        if part in TAG_MAP:
            mapped = TAG_MAP[part]
            if mapped not in tags:
                tags.append(mapped)
        else:
            # Fuzzy: check if any key is a substring
            for key, val in TAG_MAP.items():
                if key in part or part in key:
                    if val not in tags:
                        tags.append(val)
                    break
    return tags[:3] if tags else ["wisdom"]


def is_duplicate(text, seen_hashes):
    """Simple dedup based on lowercased, stripped text."""
    key = re.sub(r'\W+', '', text.lower())[:80]
    if key in seen_hashes:
        return True
    seen_hashes.add(key)
    return False


def looks_valid(text):
    """Basic quality filter — reject junk, foreign scripts, fragments."""
    if not text:
        return False
    # Length check
    if len(text) < MIN_LENGTH or len(text) > MAX_LENGTH:
        return False
    # Must have at least 3 words
    if len(text.split()) < 3:
        return False
    # Reject if majority non-ASCII (foreign script)
    ascii_ratio = sum(1 for c in text if ord(c) < 128) / len(text)
    if ascii_ratio < 0.85:
        return False
    # Reject if it looks like a URL or code snippet
    if re.search(r'https?://|www\.|\.com|<[a-z]+>', text, re.IGNORECASE):
        return False
    return True


# ── MAIN PIPELINE ────────────────────────────────────────────────────────

def run_pipeline():
    report_lines = []

    print(f"\n📂 Loading '{INPUT_FILE}'...")
    if not os.path.exists(INPUT_FILE):
        print(f"\n❌ File '{INPUT_FILE}' not found!")
        print("   Download from: https://www.kaggle.com/datasets/manann/quotes-500k")
        print("   Save as 'quotes_raw.csv' in this folder, then re-run.\n")
        return

    # Try to detect column names flexibly
    df = pd.read_csv(INPUT_FILE, on_bad_lines='skip')
    print(f"   Raw rows loaded: {len(df):,}")
    print(f"   Columns found:   {list(df.columns)}")
    report_lines.append(f"Raw rows: {len(df):,}")
    report_lines.append(f"Columns:  {list(df.columns)}")

    # Normalize column names
    df.columns = [c.strip().lower() for c in df.columns]
    col_map = {}
    for col in df.columns:
        if any(k in col for k in ['quote', 'text', 'content', 'body']):
            col_map['text'] = col
        elif any(k in col for k in ['author', 'speaker', 'name', 'by']):
            col_map['author'] = col
        elif any(k in col for k in ['tag', 'category', 'topic', 'genre', 'subject']):
            col_map['tags'] = col

    if 'text' not in col_map:
        print("❌ Could not find a quote text column. Please check your CSV headers.")
        return

    print(f"\n🔎 Column mapping: {col_map}")
    report_lines.append(f"Column mapping: {col_map}")

    # ── CLEANING PASS ──
    print("\n🧹 Cleaning and filtering...")
    results = []
    seen_hashes = set()
    stats = Counter()

    for i, row in tqdm(df.iterrows(), total=len(df)):
        raw_text   = row.get(col_map.get('text', ''), '')
        raw_author = row.get(col_map.get('author', ''), 'Unknown') if 'author' in col_map else 'Unknown'
        raw_tags   = row.get(col_map.get('tags', ''), '') if 'tags' in col_map else ''

        text          = clean_text(raw_text)
        author, work  = clean_author(raw_author)
        tags          = normalize_tags(raw_tags)

        if not looks_valid(text):
            stats['invalid_text'] += 1
            continue
        if is_duplicate(text, seen_hashes):
            stats['duplicate'] += 1
            continue
        if author == "Unknown":
            stats['unknown_author'] += 1
            # Still keep it — many good anonymous quotes exist
            # But skip if you want: continue

        stats['kept'] += 1
        results.append({
            "id":     stats['kept'] - 1,
            "text":   text,
            "author": author,
            "desc":   work,           # source work e.g. "The Old Man and the Sea"
            "tags":   tags,
            "color":  COLORS[stats['kept'] % len(COLORS)]
        })

        if stats['kept'] >= TARGET_COUNT:
            break

    # ── REPORT ──
    print(f"\n📊 Pipeline Results:")
    print(f"   ✅ Kept:            {stats['kept']:,}")
    print(f"   ❌ Invalid text:    {stats['invalid_text']:,}")
    print(f"   ❌ Duplicates:      {stats['duplicate']:,}")
    print(f"   ⚠️  Unknown author:  {stats['unknown_author']:,}")

    report_lines += [
        f"\nPipeline Results:",
        f"  Kept:           {stats['kept']:,}",
        f"  Invalid text:   {stats['invalid_text']:,}",
        f"  Duplicates:     {stats['duplicate']:,}",
        f"  Unknown author: {stats['unknown_author']:,}",
    ]

    # Tag distribution
    all_tags = [t for q in results for t in q['tags']]
    tag_counts = Counter(all_tags).most_common()
    print(f"\n🏷️  Tag distribution:")
    for tag, count in tag_counts:
        print(f"   {tag:<15} {count:,}")
    report_lines.append("\nTag distribution:")
    for tag, count in tag_counts:
        report_lines.append(f"  {tag}: {count:,}")

    # ── WRITE OUTPUTS ──
    print(f"\n💾 Writing '{OUTPUT_FULL}'...")
    with open(OUTPUT_FULL, 'w', encoding='utf-8') as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    size_mb = os.path.getsize(OUTPUT_FULL) / 1_000_000
    print(f"   Done — {len(results):,} quotes, {size_mb:.1f} MB")

    print(f"💾 Writing '{OUTPUT_SAMPLE}' (first {SAMPLE_COUNT:,})...")
    sample = results[:SAMPLE_COUNT]
    with open(OUTPUT_SAMPLE, 'w', encoding='utf-8') as f:
        json.dump(sample, f, ensure_ascii=False, indent=2)
    size_mb_s = os.path.getsize(OUTPUT_SAMPLE) / 1_000_000
    print(f"   Done — {len(sample):,} quotes, {size_mb_s:.1f} MB")

    with open(REPORT_FILE, 'w') as f:
        f.write('\n'.join(report_lines))
    print(f"📋 Report saved to '{REPORT_FILE}'")

    print("\n✅ Pipeline complete! Next steps:")
    print("   1. Test with quotes_10k.json in your app first")
    print("   2. Swap in quotes.json when you're ready for the full dataset")
    print("   3. For production: host quotes.json on a CDN or simple API")
    print("      and lazy-load in batches of ~500 quotes at a time\n")


if __name__ == "__main__":
    run_pipeline()
