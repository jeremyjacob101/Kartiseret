import { useMovieDisplayPreferences } from "../contexts/MovieDisplayPreferencesContext";
import { forwardRef, useCallback, useState } from "react";
import { useLocale } from "../i18n/locale";

type MoviePosterArtworkProps = {
  title: string;
  tmdbId?: string;
  imageSrc?: string;
  hebrewPosterSrc?: string;
  hebrewPosterSrcSet?: string;
  width?: number;
  height?: number;
  imageSrcSet?: string;
  imageSizes?: string;
  alt?: string;
  className?: string;
  fallbackClassName?: string;
  fallbackTitleClassName?: string;
  loading?: "eager" | "lazy";
  decoding?: "async" | "auto" | "sync";
  fetchPriority?: "high" | "low" | "auto";
  draggable?: boolean;
  showFallbackWhileLoading?: boolean;
  deferRequest?: boolean;
};

type PosterFallbackProps = {
  title: string;
  fallbackClassName?: string;
  fallbackTitleClassName?: string;
  isDecorative: boolean;
};

type LoadingFallbackPosterImageProps = PosterFallbackProps & {
  resolvedAlt: string;
  resolvedImageSrc: string;
  resolvedImageSrcSet?: string;
  resolvedImageSizes: string;
  onSourceError?: () => void;
  deferRequest: boolean;
  className?: string;
  loading?: "eager" | "lazy";
  decoding: "async" | "auto" | "sync";
  fetchPriority?: "high" | "low" | "auto";
  draggable: boolean;
};

function PosterFallback({
  title,
  fallbackClassName,
  fallbackTitleClassName,
  isDecorative,
}: PosterFallbackProps) {
  return (
    <div
      className={["movie-poster-fallback", fallbackClassName]
        .filter(Boolean)
        .join(" ")}
      aria-hidden={isDecorative ? "true" : undefined}
    >
      <span
        className={["movie-poster-fallback-title", fallbackTitleClassName]
          .filter(Boolean)
          .join(" ")}
      >
        {title}
      </span>
    </div>
  );
}

function responsivePosterSrcSet(src: string): string | undefined {
  const match =
    /^(https?:\/\/[^/]+)?\/api\/images\/v1\/poster\/([a-f0-9]{64})\/\d+\.webp$/.exec(
      src,
    );
  if (!match) return undefined;
  return [185, 342, 780]
    .map((width) => `/api/images/v1/poster/${match[2]}/${width}.webp ${width}w`)
    .join(", ");
}

const LoadingFallbackPosterImage = forwardRef<
  HTMLImageElement,
  LoadingFallbackPosterImageProps
>(function LoadingFallbackPosterImage(
  {
    title,
    resolvedImageSrc,
    resolvedImageSrcSet,
    resolvedImageSizes,
    onSourceError,
    deferRequest,
    resolvedAlt,
    className,
    fallbackClassName,
    fallbackTitleClassName,
    loading,
    decoding,
    fetchPriority,
    draggable,
    isDecorative,
  },
  ref,
) {
  const [imageStatus, setImageStatus] = useState<
    "loading" | "loaded" | "error"
  >("loading");
  const showFallback = imageStatus !== "loaded";

  const setImageNode = useCallback(
    (node: HTMLImageElement | null) => {
      if (typeof ref === "function") {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }

      if (!node || !node.getAttribute("src") || !node.complete) {
        return;
      }

      setImageStatus(node.naturalWidth > 0 ? "loaded" : "error");
    },
    [ref],
  );

  return (
    <div className="movie-poster-artwork-shell">
      {showFallback ? (
        <PosterFallback
          title={title}
          fallbackClassName={fallbackClassName}
          fallbackTitleClassName={fallbackTitleClassName}
          isDecorative={isDecorative}
        />
      ) : null}
      <img
        ref={setImageNode}
        data-image-status={imageStatus}
        // Keep the same node. WebKit can fetch the fallback width if src
        // is exposed before srcSet, or if srcSet is removed before src.
        sizes={resolvedImageSrcSet ? resolvedImageSizes : undefined}
        {...(deferRequest
          ? { src: undefined, srcSet: undefined }
          : { srcSet: resolvedImageSrcSet, src: resolvedImageSrc })}
        alt={resolvedAlt}
        aria-hidden={isDecorative ? "true" : undefined}
        loading={deferRequest ? undefined : loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
        draggable={draggable}
        className={className}
        onLoad={() => {
          setImageStatus("loaded");
        }}
        onError={() => {
          setImageStatus("error");
          onSourceError?.();
        }}
      />
    </div>
  );
});

export const MoviePosterArtwork = forwardRef<
  HTMLImageElement,
  MoviePosterArtworkProps
>(function MoviePosterArtwork(
  {
    title,
    tmdbId,
    imageSrc,
    hebrewPosterSrc,
    hebrewPosterSrcSet,
    width,
    height,
    imageSrcSet,
    imageSizes,
    alt,
    className,
    fallbackClassName,
    fallbackTitleClassName,
    loading,
    decoding = "async",
    fetchPriority,
    draggable = false,
    showFallbackWhileLoading = false,
    deferRequest = false,
  },
  ref,
) {
  const { language } = useLocale();
  const [failedHebrewPoster, setFailedHebrewPoster] = useState<string>();
  const hebrewPoster = hebrewPosterSrc?.trim();
  const localizedPoster =
    language === "he" && hebrewPoster !== failedHebrewPoster
      ? hebrewPoster
      : undefined;
  const fallbackToEnglish = localizedPoster
    ? () => setFailedHebrewPoster(localizedPoster)
    : undefined;
  const displayPreferences = useMovieDisplayPreferences();
  const preference = tmdbId
    ? displayPreferences.preferencesById.get(tmdbId)
    : undefined;
  if (preference?.treatment === "remove") return null;
  const shouldUseStandardPoster = preference?.treatment === "standard";
  const resolvedImageSrc = shouldUseStandardPoster
    ? undefined
    : localizedPoster || imageSrc?.trim();
  const resolvedAlt = alt ?? title;
  const resolvedImageSrcSet = resolvedImageSrc
    ? (localizedPoster ? hebrewPosterSrcSet : imageSrcSet)?.trim() ||
      responsivePosterSrcSet(resolvedImageSrc)
    : undefined;
  const resolvedImageSizes = imageSizes ?? "300px";
  const isDecorative = resolvedAlt.length === 0;
  const shouldShowLoadingFallback =
    Boolean(resolvedImageSrc) && showFallbackWhileLoading;

  if (resolvedImageSrc) {
    if (shouldShowLoadingFallback) {
      return (
        <LoadingFallbackPosterImage
          key={resolvedImageSrc}
          ref={ref}
          title={title}
          resolvedImageSrc={resolvedImageSrc}
          resolvedImageSrcSet={resolvedImageSrcSet}
          resolvedImageSizes={resolvedImageSizes}
          onSourceError={fallbackToEnglish}
          deferRequest={deferRequest}
          resolvedAlt={resolvedAlt}
          className={className}
          fallbackClassName={fallbackClassName}
          fallbackTitleClassName={fallbackTitleClassName}
          loading={loading}
          decoding={decoding}
          fetchPriority={fetchPriority}
          draggable={draggable}
          isDecorative={isDecorative}
        />
      );
    }

    return (
      <img
        ref={ref}
        width={width}
        height={height}
        onError={fallbackToEnglish}
        src={deferRequest ? undefined : resolvedImageSrc}
        srcSet={deferRequest ? undefined : resolvedImageSrcSet}
        sizes={resolvedImageSrcSet ? resolvedImageSizes : undefined}
        alt={resolvedAlt}
        aria-hidden={isDecorative ? "true" : undefined}
        loading={loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
        draggable={draggable}
        className={className}
      />
    );
  }

  return (
    <PosterFallback
      title={title}
      fallbackClassName={[className, fallbackClassName]
        .filter(Boolean)
        .join(" ")}
      fallbackTitleClassName={fallbackTitleClassName}
      isDecorative={isDecorative}
    />
  );
});
