"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Photo d'un article, affichée depuis le serveur de son média. Si elle ne se charge pas (lien mort,
 * site qui refuse l'affichage de ses images ailleurs que chez lui), elle disparaît et laisse voir le
 * visuel de repli placé dessous.
 *
 * Recadrage : par défaut la photo remplit son cadre (object-fit: cover). Quand son format est trop
 * éloigné de celui du cadre (bandeau très large, visuel carré ou vertical, infographie d'une
 * fédération…), le recadrage couperait le texte ou les visages : la photo est alors montrée en entier
 * (data-fit="contain"), posée sur une copie floutée d'elle-même qui remplit le cadre.
 */
export default function SourcePhoto({ src, credit, eager = false }: { src: string; credit?: string; eager?: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const [contain, setContain] = useState(false);

  const measure = useCallback(() => {
    const img = ref.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    // On compare au cadre réellement occupé par l'image (dans la une, il dépasse un peu de la vignette
    // pour la parallaxe), donc à ce que object-fit: cover couperait vraiment.
    if (!img.clientWidth || !img.clientHeight) return;
    setContain(needsContain(img.naturalWidth / img.naturalHeight, img.clientWidth / img.clientHeight));
  }, []);

  // Une image en échec (ou déjà chargée) avant que React ne prenne la main ne déclenche pas ses événements.
  useEffect(() => {
    const img = ref.current;
    if (!img?.complete) return;
    if (img.naturalWidth === 0) setFailed(true);
    else measure();
  }, [measure]);

  if (failed) return null;
  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      data-fit={contain ? "contain" : undefined}
      onLoad={measure}
      onError={() => setFailed(true)}
    />
  );
  const backdrop = contain && !credit ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="photo-backdrop" src={src} alt="" aria-hidden="true" decoding="async" />
  ) : null;
  if (!credit) return <>{backdrop}{img}</>;
  return (
    <figure className="article-photo">
      {img}
      <figcaption>Photo : {credit}</figcaption>
    </figure>
  );
}

/**
 * Faut-il montrer la photo en entier plutôt que la recadrer ? Oui quand le recadrage enlèverait plus
 * d'environ un cinquième de l'image. Dans une petite vignette carrée, on accepte de couper davantage
 * (une photo 3:2 recadrée au carré reste lisible) : seuls les bandeaux très larges ou très hauts
 * passent en entier.
 */
export function needsContain(imageRatio: number, frameRatio: number): boolean {
  const gap = Math.max(imageRatio / frameRatio, frameRatio / imageRatio);
  const squareFrame = Math.abs(frameRatio - 1) < 0.1;
  return gap > (squareFrame ? 1.9 : 1.25);
}
