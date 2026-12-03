import Link from "next/link";
import SourcePhoto from "@/components/SourcePhoto";
import type { Replay } from "@/lib/data";
import { displayTitle, timeAgo } from "@/lib/data";
import { getSport } from "@/lib/sports";

/** Vignette d'un replay : la vidéo se lance sur sa page FightNews, avec un lien direct vers YouTube en dessous. */
export default function ReplayCard({ replay }: { replay: Replay }) {
  const sport = getSport(replay.sport);
  return (
    <article className="replay" style={{ ["--c" as string]: sport?.color ?? "#71717a" }} data-reveal-item="">
      <Link href={`/article/${replay.slug}`} className="replay-link">
        <div className="card-img replay-img">
          <span className="card-fallback" aria-hidden="true">{sport?.short}</span>
          {replay.image_url && <SourcePhoto src={replay.image_url} />}
          <span className="replay-play" aria-hidden="true" />
          <span className="replay-kind">{replay.kind}</span>
        </div>
        <h3 className="card-title">{displayTitle(replay.title)}</h3>
      </Link>
      <p className="meta">
        <span className="meta-sport">{sport?.short}</span>
        <time dateTime={replay.published_at}>{timeAgo(replay.published_at)}</time>
        <a href={replay.source_url} target="_blank" rel="noopener" className="replay-yt">
          <span>{replay.source_name.replace(/ \(YouTube\)$/, "")} sur YouTube</span> ↗
        </a>
      </p>
    </article>
  );
}
