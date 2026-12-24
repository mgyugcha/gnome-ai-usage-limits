import {test, assertEqual} from './support.js';
import {placeBar} from '../ui/bars.js';

// A fake track whose width is the width of the last child resized: setting a child's width
// changes what the track reports, as the real layout does when it invalidates the allocation.
function fakeTrack(width, height) {
    return {
        _width: width,
        height,
        get width() {
            return this._width;
        },
    };
}

function fakeActor(naturalW, naturalH, track = null) {
    return {
        x: null,
        y: null,
        width: null,
        naturalW,
        naturalH,
        get_preferred_width: () => [naturalW, naturalW],
        get_preferred_height: () => [naturalH, naturalH],
        set_x(v) {
            this.x = v;
        },
        set_y(v) {
            this.y = v;
        },
        set_width(v) {
            this.width = v;
            if (track) track._width = v;
        },
    };
}

test('bars: the tick is placed from the track width read before the fill is resized (300 px, 50 % -> x 150)', () => {
    const track = fakeTrack(300, 6);
    const fill = fakeActor(0, 6, track);
    const tick = fakeActor(2, 12);
    placeBar(track, {fill, tick}, {fill: 0.44, tick: 0.5});
    assertEqual(fill.width, 132, 'fill 44 % of 300');
    assertEqual([tick.x, tick.y], [150, -3], 'tick at 50 %, centered on the 6 px track');
});

test('bars: after the layout gives the track its 300 px back, a new placement gives the same result', () => {
    const track = fakeTrack(300, 6);
    const fill = fakeActor(0, 6, track);
    const tick = fakeActor(2, 12);
    placeBar(track, {fill, tick}, {fill: 0.44, tick: 0.5});
    track._width = 300; // the next layout pass allocates the track again
    placeBar(track, {fill, tick}, {fill: 0.44, tick: 0.5});
    assertEqual([fill.width, tick.x], [132, 150]);
});

test('bars: without a tick, only the fill is placed (the top-bar mini bar)', () => {
    const track = fakeTrack(24, 3);
    const fill = fakeActor(0, 3, track);
    placeBar(track, {fill}, {fill: 0.5});
    assertEqual(fill.width, 12);
});

test('bars: the tick stays inside the track on the right and the left', () => {
    const track = fakeTrack(300, 6);
    const fill = fakeActor(0, 6, track);
    const tick = fakeActor(2, 12);
    placeBar(track, {fill, tick}, {fill: 1, tick: 1});
    assertEqual(tick.x, 298);
    placeBar(track, {fill, tick}, {fill: 0, tick: 0});
    assertEqual(tick.x, 0);
});

test('bars: any use shows at least a round dot, 0 % shows nothing, and 100 % stays in the track', () => {
    const widthAt = (trackW, trackH, fraction) => {
        const fill = fakeActor(0, trackH);
        placeBar(fakeTrack(trackW, trackH), {fill}, {fill: fraction});
        return fill.width;
    };
    assertEqual(
        [0, 0.01, 0.03, 0.5, 1].map(f => widthAt(276, 6, f)),
        [0, 6, 8, 138, 276],
        'menu bar',
    );
    assertEqual(
        [0, 0.01, 0.03, 0.5, 1].map(f => widthAt(24, 3, f)),
        [0, 2, 2, 12, 24],
        'mini bar',
    );
});
