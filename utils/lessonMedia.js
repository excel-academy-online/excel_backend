/**
 * The video in a lesson item, or null.
 *
 * Lessons added in the dashboard were once saved with the link under `image`
 * only, which hid the video from students. New ones save `url`; this reads both.
 */
function lessonVideo(item) {
  for (const m of (item && item.medias) || []) {
    const url = m && m.type === "video" && (m.url || m.image);
    if (url) return { ...m, url };
  }
  return null;
}

module.exports = { lessonVideo };
