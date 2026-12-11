# Fixtures

| File | SHA-256 | Made by |
| --- | --- | --- |
| `reference.wav` | `66189da640d248748baea80e248a8c4e7642f1f7bc39bb2ab6914090ef7e818c` | No command. It is the reference sound of the published Sound Match demo, taken from the project's earlier, private design repository at its commit `4335bfb6` (`e2e/opendaw/reference.wav`); how it was recorded is not written down anywhere |
| `second.wav` | `02c794fb66d58baead4a8e4f67774d44d7f2f05cb293f2000975b91dd2692ba9` | `python3 make-second-wav.py`: a made-up decaying tone, for the two-input check only |

The model bundle and the plugin bundle are not fixtures and are not in the repository: `sound-match/bundle.sh` installs
the first, the release `sound-match/bundle/bundle.pin` names, `sound-match/plugin.sh` installs the second against the
digest in `sound-match/plugin.pin`.
