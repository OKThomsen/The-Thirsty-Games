/** Photos and videos taken at bars and points of interest. */
export const isVideo = (type: string) => type.startsWith('video/');
export const mediaUrl = (id: number) => `/api/photos/${id}`;

/**
 * A still preview of a photo or video: videos show their first frame with a ▶ badge (no sound,
 * nothing downloaded beyond the start).
 */
export function MediaPreview({
  id,
  type,
  alt = '',
  className,
}: {
  id: number;
  type: string;
  alt?: string;
  className?: string;
}) {
  if (!isVideo(type)) {
    return <img className={className} src={mediaUrl(id)} alt={alt} loading="lazy" />;
  }
  return (
    <span className={`media-video ${className ?? ''}`}>
      {/* #t= makes browsers show a frame instead of black. */}
      <video src={`${mediaUrl(id)}#t=0.1`} preload="metadata" muted playsInline aria-label={alt} />
      <span className="media-play">▶</span>
    </span>
  );
}
