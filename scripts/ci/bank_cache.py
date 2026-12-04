"""CI cache for the rendered Signature Bank + loop kits (the ~110 min render step).

The rendered WAVs are not in git (about 12.7 GB). zstd only shrinks them to ~85 %, which is
over GitHub's 10 GB per-repo cache budget, so the cache stores them as FLAC (lossless, ~35 %).
Restored files are byte-identical to the render: each WAV's header bytes are kept verbatim in
the manifest and every restored file is checked against its SHA-256.

  key                  print the cache key: SHA-256 over everything that changes the render
  pack   <dir>         untracked files in Samples/ -> <dir> (FLAC + manifest), round-trip checked
  unpack <dir> [--delete]   <dir> -> Samples/, every file SHA-256 checked; --delete frees disk as it goes

What goes into the key (run with the render venv's python, so the library versions are the ones
that render):
  * the renderers and every local module they import (found by walking the imports, so a new
    DSP module is picked up without editing this file)
  * tracked recipe and preset data the renderers read: assets/packs/{instruments,loop_kits}, scripts/deep_params.json,
    UserPresets/Factory/**, the tracked files in Samples/ (legacy RF_ samples, _catalog.json)
  * the committed generated files the render rewrites (FactoryBank.js, DeepParams.js, LoopBank.js,
    SampleMaps/**): a hit then means these match the render, so the git diff gate stays honest
  * Python, numpy, scipy, numba and llvmlite versions, and FORMAT below
A renderer that starts reading a new data file outside these paths must add it to DATA_PATHS.
"""
from __future__ import annotations

import ast
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from importlib import metadata
from pathlib import Path

FORMAT = "sigbank-flac-1"
ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
PROJ = ROOT / "hise_project" / "ResearchFacility"
SAMPLES = PROJ / "Samples"
ENTRY = ["build_signature_bank.py", "build_loop_lines.py"]
DATA_PATHS = [
    "assets/packs/instruments",    # build_signature_bank.py pack_files(PACK_DIR / "instruments")
    "assets/packs/loop_kits",      # build_loop_lines.py KIT_PACK_DIR (melody/ feeds MelodyBank.js, not audio)
    "scripts/deep_params.json",
    "hise_project/ResearchFacility/UserPresets/Factory",
    "hise_project/ResearchFacility/Samples",
    "hise_project/ResearchFacility/SampleMaps",
    "hise_project/ResearchFacility/Scripts/FactoryBank.js",
    "hise_project/ResearchFacility/Scripts/DeepParams.js",
    "hise_project/ResearchFacility/Scripts/LoopBank.js",
]
LIBS = ["numpy", "scipy", "numba", "llvmlite"]


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout


def local_imports(entry: list[str]) -> list[Path]:
    """Entry scripts plus every module under scripts/ they import, transitively."""
    seen: dict[str, Path] = {}
    todo = [SCRIPTS / e for e in entry]
    while todo:
        path = todo.pop()
        if path.name in seen:
            continue
        seen[path.name] = path
        for node in ast.walk(ast.parse(path.read_text(), str(path))):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
                names = [node.module]
            for n in names:
                cand = SCRIPTS / (n.split(".")[0] + ".py")
                if cand.is_file() and cand.name not in seen:
                    todo.append(cand)
    return sorted(seen.values())


def cache_key() -> str:
    h = hashlib.sha256()
    h.update(f"{FORMAT}\npython {sys.version}\n".encode())
    for lib in LIBS:
        h.update(f"{lib} {metadata.version(lib)}\n".encode())
    code = [str(p.relative_to(ROOT)) for p in local_imports(ENTRY)]
    # blob ids of the committed files (git ls-files -s): content-addressed, no file reads
    for line in git("ls-files", "-s", "--", *code, *DATA_PATHS).splitlines():
        h.update(line.encode() + b"\n")
    missing = [c for c in code if c not in git("ls-files", "--", c)]
    if missing:
        raise SystemExit(f"bank_cache: renderer modules not tracked in git: {missing}")
    return h.hexdigest()


def wav_layout(raw: bytes):
    """(header_bytes, channels, bits, rate) for a PCM WAV whose data chunk runs to EOF, else None."""
    if len(raw) < 44 or raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
        return None
    i, fmt = 12, None
    while i + 8 <= len(raw):
        cid, size = raw[i:i + 4], struct.unpack("<I", raw[i + 4:i + 8])[0]
        if cid == b"fmt ":
            fmt = struct.unpack("<HHIIHH", raw[i + 8:i + 24])
        elif cid == b"data":
            if fmt is None or i + 8 + size != len(raw):
                return None
            tag, ch, rate, _, align, bits = fmt
            if tag != 1 or bits not in (16, 24) or align != ch * bits // 8 or size % align:
                return None
            return raw[:i + 8], ch, bits, rate
        i += 8 + size + (size & 1)
    return None


def pcm_bytes(data, bits: int) -> bytes:
    """soundfile int32 frames (left-justified) -> interleaved little-endian PCM bytes."""
    import numpy as np
    if bits == 16:
        return (data >> 16).astype("<i2").tobytes()
    v = (data >> 8).astype("<i4").reshape(-1).view(np.uint8).reshape(-1, 4)
    return v[:, :3].tobytes()


def decode(flac: Path, bits: int) -> bytes:
    import soundfile as sf
    data, _ = sf.read(str(flac), dtype="int32", always_2d=True)
    return pcm_bytes(data, bits)


def pack_one(args):
    src, dst_dir = Path(args[0]), Path(args[1])
    raw = src.read_bytes()
    entry = {"name": src.name, "sha256": hashlib.sha256(raw).hexdigest(), "size": len(raw)}
    lay = wav_layout(raw) if src.suffix == ".wav" else None
    if lay:
        import numpy as np
        import soundfile as sf
        head, ch, bits, rate = lay
        width = bits // 8
        pcm = np.frombuffer(raw, np.uint8, offset=len(head)).reshape(-1, width)
        if bits == 16:
            data = pcm.view("<i2").astype(np.int32).reshape(-1, ch) << 16
        else:
            data = (np.pad(pcm, ((0, 0), (1, 0))).view("<i4") & ~0xFF).reshape(-1, ch)
        out = dst_dir / (src.name + ".flac")
        sf.write(str(out), data, rate, format="FLAC", subtype=f"PCM_{bits}")
        if hashlib.sha256(head + decode(out, bits)).hexdigest() != entry["sha256"]:
            out.unlink()
            raise RuntimeError(f"FLAC round trip not byte-exact: {src.name}")
        entry.update(kind="flac", bits=bits, header=head.hex())
    else:
        shutil.copyfile(src, dst_dir / src.name)
        entry["kind"] = "raw"
    return entry


def unpack_one(args):
    e, src_dir, dst_dir, delete = args
    src = Path(src_dir) / (e["name"] + (".flac" if e["kind"] == "flac" else ""))
    dst = Path(dst_dir) / e["name"]
    if e["kind"] == "flac":
        dst.write_bytes(bytes.fromhex(e["header"]) + decode(src, e["bits"]))
    else:
        shutil.copyfile(src, dst)
    if hashlib.sha256(dst.read_bytes()).hexdigest() != e["sha256"]:
        raise RuntimeError(f"restored file differs from the render: {e['name']}")
    if delete:
        src.unlink()
    return e["size"]


def untracked_samples() -> list[Path]:
    tracked = {Path(p).name for p in git("ls-files", "--", str(SAMPLES.relative_to(ROOT))).splitlines()}
    return sorted(p for p in SAMPLES.iterdir() if p.is_file() and p.name not in tracked)


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    workers = os.cpu_count() or 2
    if cmd == "key":
        print(cache_key())
    elif cmd == "pack" and len(sys.argv) > 2:
        dst = Path(sys.argv[2])
        dst.mkdir(parents=True, exist_ok=True)
        files = untracked_samples()
        if not files:
            raise SystemExit("bank_cache: no rendered files in Samples/ to pack")
        with ProcessPoolExecutor(workers) as ex:
            entries = list(ex.map(pack_one, [(str(f), str(dst)) for f in files], chunksize=16))
        (dst / "manifest.json").write_text(json.dumps({"format": FORMAT, "files": entries}))
        raw = sum(e["size"] for e in entries)
        packed = sum(p.stat().st_size for p in dst.iterdir())
        print(f"packed {len(entries)} files: {raw / 1e9:.2f} GB -> {packed / 1e9:.2f} GB "
              f"({sum(e['kind'] == 'flac' for e in entries)} FLAC, all round trips byte-exact)")
    elif cmd == "unpack" and len(sys.argv) > 2:
        src = Path(sys.argv[2])
        man = json.loads((src / "manifest.json").read_text())
        if man.get("format") != FORMAT:
            raise SystemExit(f"bank_cache: cache format {man.get('format')} != {FORMAT}")
        delete = "--delete" in sys.argv[3:]
        with ProcessPoolExecutor(workers) as ex:
            total = sum(ex.map(unpack_one, [(e, str(src), str(SAMPLES), delete) for e in man["files"]], chunksize=16))
        print(f"restored {len(man['files'])} files ({total / 1e9:.2f} GB), every SHA-256 matches the render")
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
