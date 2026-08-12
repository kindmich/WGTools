# Maintainer Release Checklist

1. Update `VERSION`.
2. Update `CHANGELOG.md`.
3. Update `DEFAULT_REF` in the top-level `install.sh` to the new tag.
4. Run local validation:

```bash
python3 -m compileall -q app scripts/wgtools-helper
python3 -m json.tool app/locales/en.json >/dev/null
python3 -m json.tool app/locales/ru.json >/dev/null
bash -n install.sh scripts/install.sh scripts/uninstall.sh
```

5. Search the repository for secrets/personal infrastructure before publishing.
6. Commit and push to `main`.
7. Create an annotated tag, for example:

```bash
git tag -a v0.13.2 -m "WGTools v0.13.2"
git push origin v0.13.2
```

8. Create a GitHub Release from that tag and paste the relevant changelog section.
9. Test the public one-line installer on a clean Debian VM.
10. Test backup/restore and a real client connection before marking the release stable.
