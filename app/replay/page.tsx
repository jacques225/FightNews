import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ReplayCard from "@/components/ReplayCard";
import { getReplays, PER_PAGE } from "@/lib/data";
import { SPORTS } from "@/lib/sports";

export const revalidate = 300;

export const metadata: Metadata = {
  title: "Replay",
  description: "Les combats à revoir : combats complets, résumés, directs et temps forts publiés par les chaînes YouTube officielles et les médias.",
};

type Search = Promise<{ sport?: string; page?: string }>;

export default async function ReplayPage({ searchParams }: { searchParams: Search }) {
  const { sport, page: rawPage } = await searchParams;
  const replays = await getReplays();
  const sports = SPORTS.filter((s) => replays.some((r) => r.sport === s.slug));
  const current = sports.find((s) => s.slug === sport)?.slug;
  const list = current ? replays.filter((r) => r.sport === current) : replays;

  const page = /^\d{1,4}$/.test(rawPage ?? "") ? Math.max(1, Number(rawPage)) : 1;
  const totalPages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  if (page > totalPages) notFound();
  const shown = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  const href = (opts: { sport?: string; page?: number }) => {
    const q = new URLSearchParams();
    if (opts.sport) q.set("sport", opts.sport);
    if (opts.page && opts.page > 1) q.set("page", String(opts.page));
    const s = q.toString();
    return s ? `/replay?${s}` : "/replay";
  };

  return (
    <>
      <div className="page-head comp-head">
        <h1>Replay</h1>
        <p>Tu as raté un combat ? Les combats complets, résumés et temps forts publiés par les chaînes officielles et les médias, à revoir ici ou sur YouTube.</p>
      </div>

      <nav className="comp-filters" aria-label="Filtrer par sport">
        <Link href="/replay" className="comp-filter" aria-current={!current ? "page" : undefined}>
          Tout <span>{replays.length}</span>
        </Link>
        {sports.map((s) => (
          <Link
            key={s.slug}
            href={href({ sport: s.slug })}
            className="comp-filter"
            style={{ ["--c" as string]: s.color }}
            aria-current={current === s.slug ? "page" : undefined}
          >
            {s.short} <span>{replays.filter((r) => r.sport === s.slug).length}</span>
          </Link>
        ))}
      </nav>

      {shown.length ? (
        <div className="grid grid-3" data-reveal>
          {shown.map((r) => <ReplayCard key={r.id} replay={r} />)}
        </div>
      ) : (
        <p className="empty">Pas encore de replay ici. Les nouvelles vidéos arrivent avec les actus, toutes les 30 minutes.</p>
      )}

      {totalPages > 1 && (
        <nav className="pagination" aria-label="Pages de replays">
          {page > 1 ? <Link href={href({ sport: current, page: page - 1 })} rel="prev">← Plus récents</Link> : <span />}
          <span className="pagination-info">Page {page} sur {totalPages}</span>
          {page < totalPages ? <Link href={href({ sport: current, page: page + 1 })} rel="next">Plus anciens →</Link> : <span />}
        </nav>
      )}

      <p className="cal-credit">
        Les vidéos sont celles des chaînes YouTube des organisations et des médias, lues avec le lecteur officiel de YouTube.
        Elles restent aussi dans les actus de leur rubrique.
      </p>
    </>
  );
}
