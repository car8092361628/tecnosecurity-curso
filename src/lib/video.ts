// Convierte un enlace de YouTube o Vimeo en una URL para incrustar.
export function toEmbedUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}`;
    if (host.endsWith("youtube.com")) {
      if (u.pathname.startsWith("/embed/")) return url;
      if (u.pathname.startsWith("/live/"))
        return `https://www.youtube-nocookie.com/embed/${u.pathname.split("/")[2]}`;
      const id = u.searchParams.get("v");
      if (id) return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    if (host === "vimeo.com") return `https://player.vimeo.com/video/${u.pathname.slice(1)}`;
    if (host === "player.vimeo.com") return url;
  } catch {
    return null;
  }
  return null;
}

const YT_ID = /^[A-Za-z0-9_-]{6,20}$/;

/** ID de un video de YouTube a partir de su enlace (watch, youtu.be, embed, live o shorts). */
export function youTubeId(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m)\./, "");
    let id: string | null = null;
    if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
    else if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      const [, first, second] = u.pathname.split("/");
      id = ["embed", "live", "shorts"].includes(first) ? second : u.searchParams.get("v");
    }
    return id && YT_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}
