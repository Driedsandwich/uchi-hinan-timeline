from contextlib import ExitStack
from pathlib import Path
import datetime
import hashlib
import json
import os
import re
import stat
import subprocess
import tempfile
import time
import unicodedata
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
        decoded = os.fsdecode(name)
        if ('\\' in decoded or any(unicodedata.category(c) == 'Cc' for c in decoded)
                or any(part in {'', '.', '..'} or re.match(r'^[A-Za-z]:', part) for part in decoded.split('/'))):
            raise ValueError(f'配布できるファイル名ではありません ({decoded!r})')
        path = Path(decoded)
        parts = [part.lower() for part in path.parts]
        if any(part.startswith('.env') or part in SECRET_NAMES or part.endswith(SECRET_SUFFIXES) for part in parts):
            raise ValueError(f'秘密用の名前が追跡されています ({path})')
        if mode not in {b'100644', b'100755'} or stage != b'0':
            raise ValueError(f'配布できる通常ファイルではありません ({path})')
        files.append(path)
    return sorted(files)


def read_tracked(root_fd, path, read_data):
    with ExitStack() as close:
        directory = root_fd
        for part in path.parts[:-1]:
            directory = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            close.callback(os.close, directory)
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        close.callback(os.close, fd)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ValueError(f'配布できる通常ファイルではありません ({path})')
        with os.fdopen(fd, 'rb', closefd=False) as file:
            return (file.read() if read_data else b''), info


def add_file(archive, name, data, info):
    entry = zipfile.ZipInfo(name, time.localtime(info.st_mtime)[:6])
    entry.external_attr = (info.st_mode & 0xFFFF) << 16
    archive.writestr(entry, data, zipfile.ZIP_DEFLATED)


def check_destinations(paths):
    for path in paths:
        if path.is_symlink():
            raise ValueError(f'配布ZIPの出力先がリンクです ({path.name})')


def package(root):
    tracked = tracked_files(root)
    base = root.parent
    source_zip = base / 'uchi-timeline-source.zip'
    verification_zip = base / 'uchi-timeline-verification.zip'
    destinations = (source_zip, verification_zip)
    check_destinations(destinations)
    manifest = {'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'files': []}
    with ExitStack() as close:
        root_fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        close.callback(os.close, root_fd)
        staged = []
        for _ in destinations:
            temporary = tempfile.NamedTemporaryFile(dir=base, delete=False)
            close.callback(Path(temporary.name).unlink, missing_ok=True)
            staged.append(close.enter_context(temporary))
        with zipfile.ZipFile(staged[0], 'w', zipfile.ZIP_DEFLATED) as source, \
                zipfile.ZipFile(staged[1], 'w', zipfile.ZIP_DEFLATED) as verification:
            for path in tracked:
                include_source = path != MANIFEST and not SOURCE_SKIP.intersection(path.parts)
                include_verification = path.parts[0] == 'verification' or path.parts[:2] == ('docs', 'results')
                data, info = read_tracked(root_fd, path, include_source or include_verification)
                name = path.as_posix()
                if include_source:
                    manifest['files'].append({'path': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
                    add_file(source, f'uchi-timeline/{name}', data, info)
                if include_verification:
                    add_file(verification, name, data, info)
            source.writestr(f'uchi-timeline/{MANIFEST}', json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        source_bytes, verification_bytes = (temporary.tell() for temporary in staged)
        for temporary in staged:
            temporary.close()
        check_destinations(destinations)
        for temporary, destination in zip(staged, destinations):
            os.replace(temporary.name, destination)
    print(json.dumps({'source_files': len(manifest['files']) + 1, 'source_zip_bytes': source_bytes,
                      'verification_zip_bytes': verification_bytes}))


if __name__ == '__main__':
    try:
        package(Path(__file__).resolve().parents[1])
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        raise SystemExit(f'配布ZIPを作成できません ({exc})') from exc
