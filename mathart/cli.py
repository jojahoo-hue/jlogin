"""mathart CLI — formula-driven generative art."""

import argparse
import sys
import os

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def cmd_sacred(args):
    from mathart.sacred import GENERATORS
    name = args.name
    if name not in GENERATORS:
        print(f"Unknown sacred design '{name}'. Available: {', '.join(GENERATORS)}", file=sys.stderr)
        sys.exit(1)
    fn = GENERATORS[name]
    kwargs = {"size": args.size, "out_dir": args.out}
    if name in ("sri-yantra", "metatron"):
        kwargs["mode"] = args.mode
    if name == "mandala":
        kwargs["petals"] = args.petals
        kwargs["rings"] = args.rings
    out = fn(**kwargs)
    print(f"Saved: {out}")


def cmd_plot(args):
    from mathart.plot import PLOTS
    name = args.name
    if name not in PLOTS:
        print(f"Unknown plot '{name}'. Available: {', '.join(PLOTS)}", file=sys.stderr)
        sys.exit(1)
    out = PLOTS[name](size=args.size, out_dir=args.out)
    print(f"Saved: {out}")


def cmd_render(args):
    from mathart.render import RENDERS
    name = args.name
    if name not in RENDERS:
        print(f"Unknown render target '{name}'. Available: {', '.join(RENDERS)}", file=sys.stderr)
        sys.exit(1)
    fn = RENDERS[name]
    kwargs = {"out_dir": args.out}
    if hasattr(args, "width") and args.width:
        kwargs["width"] = args.width
    out = fn(**kwargs)
    print(f"Saved: {out}")


def cmd_trace(args):
    from mathart.trace import trace_image
    out = trace_image(
        img_path=args.input,
        harmonics=args.harmonics,
        size=args.size,
        name=args.name,
        out_dir=args.out,
        save_formula=getattr(args, "save_formula", False),
    )
    print(f"Saved: {out}")


def cmd_site(args):
    from mathart.site import build_manifest
    res = build_manifest(REPO_ROOT)
    print(f"Site updated: {res['count']} artefacts indexed → manifest.json + manifest.js")


def cmd_original(args):
    import datetime
    from mathart.original import creer
    date = args.date or datetime.date.today().isoformat()
    for p in creer(date, args.count, args.size, args.out):
        print(f"{p['id']}  (proximité max {p['proximite_max']})")


def cmd_vitrine(args):
    from mathart.vitrine import construire
    n = construire(args.selection, out=args.out, titre=args.titre)
    print(f"{n} œuvres prêtes dans {args.out}/")


def cmd_list(args):
    from mathart.sacred import GENERATORS
    from mathart.plot import PLOTS
    from mathart.render import RENDERS

    print("=== mathart inventory ===\n")
    print("Sacred designs:")
    for k in GENERATORS:
        print(f"  sacred {k}")
    print("\nPlots:")
    for k in PLOTS:
        print(f"  plot {k}")
    print("\nRender targets:")
    for k in RENDERS:
        print(f"  render {k}")
    print("\nTrace: any PNG/JPEG via FFT contour reconstruction")

    # List existing gallery artefacts
    gallery = os.path.join(os.path.dirname(os.path.dirname(__file__)), "gallery")
    if os.path.isdir(gallery):
        svgs = []
        pngs = []
        for root, dirs, files in os.walk(gallery):
            for f in files:
                fp = os.path.join(root, f)
                rel = os.path.relpath(fp, gallery)
                if f.endswith(".svg"):
                    svgs.append(rel)
                elif f.endswith(".png"):
                    pngs.append(rel)
        if svgs or pngs:
            print(f"\nGallery artefacts ({len(svgs)} SVG, {len(pngs)} PNG):")
            for p in sorted(svgs + pngs):
                print(f"  gallery/{p}")


def main():
    parser = argparse.ArgumentParser(
        prog="mathart",
        description="Formula-driven generative art for Cricut SVG stencils",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    # sacred
    p_sacred = sub.add_parser("sacred", help="Generate sacred geometry SVG")
    p_sacred.add_argument("name", help="Design name (sri-yantra, flower, metatron, mandala)")
    p_sacred.add_argument("--size", type=int, default=800)
    p_sacred.add_argument("--mode", default="outline", choices=["outline", "silhouette"])
    p_sacred.add_argument("--petals", type=int, default=12)
    p_sacred.add_argument("--rings", type=int, default=4)
    p_sacred.add_argument("--out", default="gallery")
    p_sacred.set_defaults(func=cmd_sacred)

    # plot
    p_plot = sub.add_parser("plot", help="Generate mathematical plot SVG")
    p_plot.add_argument("name", help="Plot name (streamlines, superformula, harmonograph, spirograph)")
    p_plot.add_argument("--size", type=int, default=800)
    p_plot.add_argument("--out", default="gallery")
    p_plot.set_defaults(func=cmd_plot)

    # render
    p_render = sub.add_parser("render", help="Render reference image as PNG")
    p_render.add_argument("name", help="Render target (horse, forest)")
    p_render.add_argument("--width", type=int, default=1600)
    p_render.add_argument("--out", default="gallery")
    p_render.set_defaults(func=cmd_render)

    # trace
    p_trace = sub.add_parser("trace", help="Fourier-trace a PNG into SVG")
    p_trace.add_argument("input", help="Input PNG path")
    p_trace.add_argument("--harmonics", type=int, default=60)
    p_trace.add_argument("--size", type=int, default=800)
    p_trace.add_argument("--name", default="traced")
    p_trace.add_argument("--out", default="gallery")
    p_trace.add_argument("--save-formula", action="store_true", dest="save_formula",
                         help="Also save Fourier coefficients as a reusable JSON formula")
    p_trace.set_defaults(func=cmd_trace)

    # site
    p_site = sub.add_parser("site", help="Rebuild manifest.json and manifest.js from gallery")
    p_site.set_defaults(func=cmd_site)

    # original
    p_o = sub.add_parser("original", help="Create new, never-repeated pieces")
    p_o.add_argument("--count", type=int, default=3)
    p_o.add_argument("--size", type=int, default=1400)
    p_o.add_argument("--date", help="YYYY-MM-DD (default: today)")
    p_o.add_argument("--out", default="gallery/originaux")
    p_o.set_defaults(func=cmd_original)

    # vitrine
    p_v = sub.add_parser("vitrine", help="Build the public site from selection.txt")
    p_v.add_argument("--selection", default="selection.txt")
    p_v.add_argument("--out", default="dist")
    p_v.add_argument("--titre", default="Géométries")
    p_v.set_defaults(func=cmd_vitrine)

    # list
    p_list = sub.add_parser("list", help="List available works and gallery artefacts")
    p_list.set_defaults(func=cmd_list)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
