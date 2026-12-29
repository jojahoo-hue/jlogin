# BODY module: working notes

Owner files: SITE/tools/athlete-bake/**, SITE/assets/athletes/**, SITE/js/game/render/athlete/body/**,
SITE/dev/body.html, SITE/tests/body.*.test.mjs. Scratch: this folder.

## Status log (newest last)
- [start] Read SPEC, contracts, THREE notes. Nothing existed before (fresh start).
- Plan (decided):
  * Bake (python) evaluates every part (skin+eyes, kit field, kit GK, hair styles, brows/lashes, shoes) on a
    per-category reference athlete shape and on reference+axis for each morph axis; stores base + sparse deltas.
    Runtime sums axes on the CPU at create() (no GPU morph targets), recomputes normals, joints are linear too.
  * LODs by half-edge-collapse decimation (vertices are a subset of L0 vertices, so deltas/weights/uvs carry over).
  * 3 draw calls per athlete: skin(+eyes, vertex-colour tint), kit(+shoes, one canvas atlas per team with one
    front/back tile per player so numbers need no shader patch), hair(+brows+lashes, alpha test).
