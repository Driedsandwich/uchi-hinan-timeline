from pathlib import Path
import datetime
import hashlib
import json
import os
import stat
import subprocess
import tempfile
import zipfile


SOURCE_SKIP = {'node_modules', '.git', 'dist', 'release', 'verification'}
SECRET_NAMES = {'.vercel', '.aws', '.ssh', '.netrc', '.npmrc.private', 'id_rsa', 'id_ed25519'}
SECRET_SUFFIXES = ('.pem', '.key', '.p12', '.pfx')
MANIFEST = Path('SOURCE-MANIFEST.json')


def tracked_files(root):
    entries = subprocess.check_output(['git', 'ls-files', '--stage', '-z'], cwd=root)
    files = []
    for entry in entries.split(b'\0')[:-1]:
        header, name = entry.split(b'\t', 1)
        mode, _, stage = header.split()
        path = Path(os.fsdecode(name))
        parts = [part.lower() for part in path.parts]
        if any(part.startswith('.env') or part in SECRET_NAMES or part.endswith(SECRET_SUFFIXES) for part in parts):
            raise ValueError(f'秘密用の名前が追跡されています ({path})')
        if mode not in {b'100644', b'100755'} or stage != b'0':
            raise ValueError(f'配布できる通常ファイルではありません ({path})')
        current = root
        for part in path.parts[:-1]:
            current = current / part
            if not stat.S_ISDIR(current.lstat().st_mode):
                raise ValueError(f'配布できるディレクトリではありません ({current.relative_to(root)})')
        if not stat.S_ISREG((root / path).lstat().st_mode):
            raise ValueError(f'配布できる通常ファイルではありません ({path})')
        files.append(path)
    return sorted(files)


def package(root):
    tracked = tracked_files(root)
    source = [path for path in tracked if path != MANIFEST and not SOURCE_SKIP.intersection(path.parts)]
    verification = [path for path in tracked if path.parts[0] == 'verification' or path.parts[:2] == ('docs', 'results')]
    base = root.parent
    source_zip = base / 'uchi-timeline-source.zip'
    verification_zip = base / 'uchi-timeline-verification.zip'
    manifest = {'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'files': []}
    with tempfile.TemporaryDirectory(dir=base) as temporary:
        staged_source = Path(temporary) / source_zip.name
        staged_verification = Path(temporary) / verification_zip.name
        with zipfile.ZipFile(staged_source, 'w', zipfile.ZIP_DEFLATED) as archive:
            for path in source:
                data = (root / path).read_bytes()
                manifest['files'].append({'path': path.as_posix(), 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
                archive.writestr(zipfile.ZipInfo.from_file(root / path, f'uchi-timeline/{path.as_posix()}'), data, zipfile.ZIP_DEFLATED)
            archive.writestr(f'uchi-timeline/{MANIFEST}', json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        with zipfile.ZipFile(staged_verification, 'w', zipfile.ZIP_DEFLATED) as archive:
            for path in verification:
                archive.write(root / path, path.as_posix())
        staged_source.replace(source_zip)
        staged_verification.replace(verification_zip)
    print(json.dumps({'source_files': len(source) + 1, 'source_zip_bytes': source_zip.stat().st_size,
                      'verification_zip_bytes': verification_zip.stat().st_size}))


if __name__ == '__main__':
    try:
        package(Path(__file__).resolve().parents[1])
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        raise SystemExit(f'配布ZIPを作成できません ({exc})') from exc
