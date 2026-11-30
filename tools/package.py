"""Create the two local connector archives from the release sources and verified runtimes."""
import argparse
import hashlib
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "connector"
VERSION = "0.3.0"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_archive(output, prefix, entries):
    records = []
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        def put(name, contents, mode=0o644):
            info = zipfile.ZipInfo(f"{prefix}/{name}", (2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (0o100000 | mode) << 16
            archive.writestr(info, contents, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)

        for name, (source, mode) in sorted(entries.items()):
            data = source.read_bytes()
            put(name, data, mode)
            records.append(f"{digest(data)}  {name}\n")
        put("manifest.sha256", "".join(records).encode("utf-8"))
    print(f"{digest(output.read_bytes())}  {output.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--windows-runtime", required=True, type=Path, help="official node.exe")
    parser.add_argument("--windows-license", required=True, type=Path)
    parser.add_argument("--windows-build", required=True, type=Path, help="directory with MarvisGPT.exe and bin/{Vault,MarvisTray}.exe")
    parser.add_argument("--mac-runtime", required=True, type=Path, help="extracted official darwin-arm64 tarball")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    common = {"LICENSE": (ROOT / "LICENSE", 0o644), "THIRD-PARTY.md": (SRC / "THIRD-PARTY.md", 0o644)}
    for pattern in ("app/*.cjs", "ui/*.css", "ui/*.html", "ui/*.js", "tests/*.test.cjs", "licenses/AGY-Lab-MIT.txt"):
        for source in SRC.glob(pattern):
            common[source.relative_to(SRC).as_posix()] = (source, 0o644)
    windows = dict(common)
    for name in ("MarvisGPT.exe", "bin/Vault.exe", "bin/MarvisTray.exe"):
        windows[name] = (args.windows_build / name, 0o755)
    for name in ("src/Launcher.cs", "src/Vault.cs", "src/Tray.cs", "src/build.ps1", "automation/fill-windows.ps1"):
        windows[name] = (SRC / name, 0o644)
    windows["runtime/node.exe"] = (args.windows_runtime, 0o755)
    windows["licenses/Node-LICENSE.txt"] = (args.windows_license, 0o644)
    mac = dict(common)
    mac["runtime/node"] = (args.mac_runtime / "bin" / "node", 0o755)
    mac["licenses/Node-LICENSE.txt"] = (args.mac_runtime / "LICENSE", 0o644)
    mac["启动连接器.command"] = (SRC / "src/start-mac.command", 0o755)
    for name in ("src/menu-mac.js", "automation/fill-mac.js"):
        mac[name] = (SRC / name, 0o644)
    for platform, entries in (("Windows-x64", windows), ("macOS-Apple-Silicon", mac)):
        write_archive(args.output / f"Marvis-GPT-Local-{VERSION}-{platform}.zip", f"Marvis-GPT-{platform}", entries)


if __name__ == "__main__":
    main()
