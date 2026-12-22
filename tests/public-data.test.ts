import {crc32, deflateSync} from 'node:zlib';
import {PNG} from 'pngjs';
import {expect, it} from 'vitest';
import {geocode, hazardsAt, readTile} from '../server/public-data';

const point = {lat: 35.7, lon: 139.8, label: '試験点'};
const features = Array.from({length: 8}, (_, i) => ({
  geometry: {type: 'Point', coordinates: [point.lon, point.lat]},
  properties: {title: `試験用住所 ${i + 1}`}
}));
const expected = features.map(f => ({...point, label: f.properties.title}));

it('住所検索は先頭8件の候補を順に返す', async () => {
  await expect(geocode('試験用住所', async () => Response.json(features))).resolves.toEqual(expected);
  await expect(geocode('試験用住所', async () => Response.json([...features, null]))).resolves.toEqual(expected);
});

it('住所検索は応答が256000バイトを超えたら受け付けない', async () => {
  const json = JSON.stringify(features);
  const body = json + ' '.repeat(256_000 - Buffer.byteLength(json));
  await expect(geocode('試験用住所', async () => new Response(body))).resolves.toEqual(expected);
  await expect(geocode('試験用住所', async () => new Response(body + ' '))).rejects.toThrow('応答が大きすぎます');
});

it('住所検索は応答が1000件を超えたら候補を検証しない', async () => {
  const body = [null, ...Array.from({length: 1000}, () => features[0])];
  await expect(geocode('試験用住所', async () => Response.json(body))).rejects.toThrow('住所検索の応答件数が多すぎます');
});

function tile() {
  const png = new PNG({width: 256, height: 256});
  png.data.fill(0);
  png.data.set([1, 2, 3, 255]);
  return PNG.sync.write(png);
}

it('256pxのPNGから指定位置の色を読み取る', () => {
  const data = tile();
  expect(readTile(data, 0, 0)).toEqual([1, 2, 3, 255]);
  expect(readTile(data, 1, 0)).toEqual([0, 0, 0, 0]);
});

it('地図画像はヘッダーを1つだけ持ち終端で終わる', () => {
  const data = tile();
  const headerEnd = 8 + 12 + 13;
  const repeatedHeader = Buffer.concat([data.subarray(0, headerEnd), data.subarray(8, headerEnd), data.subarray(headerEnd)]);
  expect.soft(() => readTile(repeatedHeader, 0, 0)).toThrow();
  expect(() => readTile(Buffer.concat([data, Buffer.from('余白')]), 0, 0)).toThrow();
});

it('末尾までそろっていない地図画像は取得できずと扱う', async () => {
  const incomplete = tile().subarray(0, -1);
  const hazards = await hazardsAt(point, async () => new Response(new Uint8Array(incomplete)));
  expect(hazards.length).toBeGreaterThan(0);
  expect(hazards.every(hazard => hazard.status === 'unavailable')).toBe(true);
});

it('飛び越し走査の地図画像を受け付けない', () => {
  const data = tile();
  data[28] = 1;
  data.writeUInt32BE(crc32(data.subarray(12, 29)), 29);
  expect(() => readTile(data, 0, 0)).toThrow('256px PNG');
});

it('画素と行の情報を超えて展開される地図画像を受け付けない', () => {
  const data = tile();
  const pixels = deflateSync(Buffer.alloc(256 * (256 * 4 + 1) + 1));
  const chunk = Buffer.alloc(pixels.length + 12);
  chunk.writeUInt32BE(pixels.length);
  chunk.write('IDAT', 4);
  pixels.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  const oversized = Buffer.concat([data.subarray(0, 33), chunk, data.subarray(-12)]);
  expect(() => readTile(oversized, 0, 0)).toThrow();
});
