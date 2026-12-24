// Sizes are CSS. St reports the track's size in physical pixels, the units of the allocation, so
// no scale factor is applied. The track is read once, before a child is resized: resizing a child
// invalidates the allocation, and a later read can return the child's preferred width.

// `parts` = {fill, tick?}; `fractions` = {fill, tick?} from 0 to 1.
export function placeBar(track, parts, fractions) {
    const width = track.width;
    const height = track.height;
    const tickW = parts.tick ? parts.tick.get_preferred_width(-1)[1] : 0;
    const tickH = parts.tick ? parts.tick.get_preferred_height(-1)[1] : 0;

    // A fill narrower than it is high would stick out of the track's round end, so any use shows at
    // least a dot (even, so both ends get the same radius).
    const fillH = parts.fill.get_preferred_height(-1)[1];
    const dot = Math.min(width, 2 * Math.floor(fillH / 2));
    parts.fill.set_width(fractions.fill > 0 ? Math.max(dot, Math.round(width * fractions.fill)) : 0);
    if (!parts.tick) return;
    const x = Math.min(Math.max(0, width - tickW), Math.round(width * fractions.tick));
    parts.tick.set_x(x);
    parts.tick.set_y(Math.round((height - tickH) / 2));
}
