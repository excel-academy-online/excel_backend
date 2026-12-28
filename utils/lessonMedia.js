const EXTENSIONS = {
  video: /\.(mp4|m4v|mov|webm)$/i,
  pdf: /\.pdf$/i,
  doc: /\.docx?$/i,
  slides: /\.pptx?$/i,
  sheet: /\.xlsx?$/i,
  image: /\.(jpe?g|png|webp|gif)$/i,
  audio: /\.mp3$/i,
};

/** What a saved file is: its ending first, as the saved type was sometimes "unknown". */
function kindOf(m) {
  const path = String(m.url || m.image || "").split("?")[0];
  const known = Object.keys(EXTENSIONS).find((k) => EXTENSIONS[k].test(path));
  return known || (["video", "pdf", "doc", "image"].includes(m.type) ? m.type : "file");
}

/** Everything in a lesson item students read rather than watch: PDFs, Office files, pictures, audio. */
function lessonFiles(item) {
  return ((item && item.medias) || [])
    .filter((m) => m && (m.url || m.image) && kindOf(m) !== "video")
    .map((m) => ({ url: m.url || m.image, kind: kindOf(m), size: Number(m.size) || 0 }));
}

/**
 * The video in a lesson item, or null.
 *
 * Lessons added in the dashboard were once saved with the link under `image`
 * only, which hid the video from students. New ones save `url`; this reads both.
 */
function lessonVideo(item) {
  for (const m of (item && item.medias) || []) {
    const url = m && (m.url || m.image);
    if (url && kindOf(m) === "video") return { ...m, url };
  }
  return null;
}

module.exports = { lessonVideo, lessonFiles, kindOf };
