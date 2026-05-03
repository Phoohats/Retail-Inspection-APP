# Modules

This folder is reserved for TL1/TL2/TL3 development staging when a future change is large enough to need isolated module work before merging into the main app.

Current app runtime still lives in:

```text
index.html
inspect.html
dashboard.html
assets/
src/
```

Use `modules/` for experiments, refactors, and future extracted features only when isolation is useful. Stable runtime code should be merged back into the normal architecture after TL3 checks pass.

