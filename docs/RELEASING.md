# Maintainer Release Checklist

1. Update `VERSION`.
2. Update `CHANGELOG.md`.
3. Confirm the top-level `install.sh` still resolves the latest stable published GitHub Release by default (do not hard-code the new tag).
4. Run local validation:

```bash
python3 -m compileall -q app scripts/wgtools-helper
python3 -m json.tool app/locales/en.json >/dev/null
python3 -m json.tool app/locales/ru.json >/dev/null
bash -n install.sh scripts/install.sh scripts/uninstall.sh
python3 -m unittest -q tests.test_telegram_audit
```

5. Search the repository for secrets/personal infrastructure before publishing.
6. Commit and push to `main`.
7. Create an annotated tag, for example:

```bash
git tag -a v0.20.2 -m "WGTools v0.20.2"
git push origin v0.20.2
```

8. Create a GitHub Release from that tag and paste the relevant changelog section.
9. Test the public one-line installer on clean Debian and Ubuntu VMs.
10. Test backup/restore and a real client connection before marking the release stable.
11. From an installed release that already contains the updater, test **Settings → About → Check for updates / Update WGTools** against the new published release. Verify the pre-update backups, temporary web restart and final version.
12. For the first updater-capable release, a full end-to-end update test can be performed on a disposable VM by installing the release code, temporarily lowering only `/opt/wgtools/VERSION`, then updating back to the real published release. Never use this trick on production.
