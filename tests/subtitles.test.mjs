import assert from 'node:assert/strict';
import test from 'node:test';
import { toSRT, toVTT } from '../src/subtitles.ts';

function word(text, start, end) {
  return { text, start, end };
}

test('TinyPar boundaries start a fresh cue with the actual word time', () => {
  const words = [word('One', 0, 0.6), {...word('Two', 0.7, 1), join:true, breakBefore:'paragraph'}];
  assert.match(toSRT(words), /One\n\n2\n00:00:00,700 --> 00:00:01,000\nTwo/);
  assert.equal(toVTT(words).match(/-->/g)?.length, 2);
});

test('formats and numbers cues at sentence and pause boundaries', () => {
  const words = [
    word('Hello', 0.125, 0.415),
    word('world', 0.44, 0.79),
    word('.', 0.79, 0.8),
    word('Next', 0.82, 1.099),
    word('cue', 1.1, 1.4),
    word('After the pause', 2.98, 3.42),
  ];

  assert.equal(toSRT(words),
    '1\n00:00:00,125 --> 00:00:00,800\nHello world.\n\n'
    + '2\n00:00:00,820 --> 00:00:01,400\nNext cue\n\n'
    + '3\n00:00:02,980 --> 00:00:03,420\nAfter the pause\n\n');
  assert.equal(toVTT(words),
    'WEBVTT\n\n00:00:00.125 --> 00:00:00.800\nHello world.\n\n'
    + '00:00:00.820 --> 00:00:01.400\nNext cue\n\n'
    + '00:00:02.980 --> 00:00:03.420\nAfter the pause\n\n');
});

test('uses hour fields, carries rounded milliseconds, and prevents overlapping and empty cues', () => {
  const words = [
    word('One.', 3661.9996, 3662.9),
    word('Two.', 3662, 3662),
    word('Three', 3662, 3662),
  ];
  assert.deepEqual(toSRT(words).match(/^\d\d:[^\n]+/gmu), [
    '01:01:02,000 --> 01:01:02,001',
    '01:01:02,001 --> 01:01:02,002',
    '01:01:02,002 --> 01:01:02,003',
  ]);
});

test('escapes cue text and normalizes whitespace', () => {
  const words = [word('  A\n &\tB <i> --> C\u0000 ', 0, 0.8)];
  assert.equal(toVTT(words), 'WEBVTT\n\n00:00:00.000 --> 00:00:00.800\nA &amp; B &lt;i&gt; --&gt; C\n\n');
  assert.equal(toSRT(words), '1\n00:00:00,000 --> 00:00:00,800\nA &amp; B &lt;i&gt; --&gt; C\n\n');
  assert.equal(toSRT([]), '');
  assert.equal(toVTT([]), 'WEBVTT\n\n');
});

test('wraps Chinese text without inserting spaces or starting a line with a comma', () => {
  const phrase = '我今天早上和朋友们一起坐地铁去很远的地方，然后我们在山边拍照。';
  const words = Array.from(phrase, (text, index) => word(text, index / 20, (index + 1) / 20));
  const [, , ...body] = toSRT(words).trimEnd().split('\n');
  assert.equal(body.length, 2);
  assert.equal(body.join(''), phrase);
  assert.ok(body.every(line => !line.startsWith('，')));
});

test('preserves Korean word spacing and attaches Japanese segments', () => {
  const words = [
    word('안녕', 0, 0.3),
    word('세상아!', 0.3, 0.6),
    word('こんにちは', 0.6, 0.9),
    word('世界。', 0.9, 1.2),
  ];
  assert.equal(toSRT(words), '1\n00:00:00,000 --> 00:00:00,600\n안녕 세상아!\n\n'
    + '2\n00:00:00,600 --> 00:00:01,200\nこんにちは世界。\n\n');
});

test('limits cue duration and wraps ordinary words at spaces', () => {
  const words = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'
    .split(' ').map((text, index) => word(text, index * 0.52, (index + 1) * 0.52));
  const cues = toVTT(words).trimEnd().split('\n\n').slice(1);
  assert.equal(cues.length, 2);
  assert.ok(cues[0].startsWith('00:00:00.000 --> 00:00:05.720\n'));
  const lines = cues.flatMap(cue => cue.split('\n').slice(1));
  assert.ok(lines.every(line => line.length <= 42));
  assert.equal(lines.join(' '), words.map(({ text }) => text).join(' '));
});
