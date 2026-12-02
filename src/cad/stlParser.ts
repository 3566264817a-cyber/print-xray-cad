import { normalizeMeshToOriginAndBed } from './geometryPrimitives.ts';
import type { CadMesh } from './types.ts';

function isBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 84) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = view.getUint32(80, true);
  const expected = 84 + triCount * 50;
  return expected === bytes.byteLength || (expected < bytes.byteLength && bytes.byteLength - expected <= 4);
}

/**
 * Parses either Binary or ASCII `.stl` bytes into an indexed, vertex-welded CadMesh
 * grounded at Z = 0 and centered in XY.
 */
export function parseStl(input: ArrayBuffer | Uint8Array, name = 'imported_stl'): CadMesh {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength === 0) {
    throw new Error('Empty STL buffer');
  }

  const vertMap = new Map<string, number>();
  const positions: number[] = [];
  const indices: number[] = [];

  const addVertex = (x: number, y: number, z: number): number => {
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    const existing = vertMap.get(key);
    if (existing !== undefined) return existing;
    const idx = positions.length / 3;
    positions.push(x, y, z);
    vertMap.set(key, idx);
    return idx;
  };

  if (isBinaryStl(bytes)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triCount = view.getUint32(80, true);
    let offset = 84;
    for (let t = 0; t < triCount; t++) {
      // Skip 12-byte stored normal and recompute reliably from vertices
      const x1 = view.getFloat32(offset + 12, true);
      const y1 = view.getFloat32(offset + 16, true);
      const z1 = view.getFloat32(offset + 20, true);
      const x2 = view.getFloat32(offset + 24, true);
      const y2 = view.getFloat32(offset + 28, true);
      const z2 = view.getFloat32(offset + 32, true);
      const x3 = view.getFloat32(offset + 36, true);
      const y3 = view.getFloat32(offset + 40, true);
      const z3 = view.getFloat32(offset + 44, true);
      offset += 50;

      const i0 = addVertex(x1, y1, z1);
      const i1 = addVertex(x2, y2, z2);
      const i2 = addVertex(x3, y3, z3);
      if (i0 !== i1 && i1 !== i2 && i2 !== i0) {
        indices.push(i0, i1, i2);
      }
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    const vertexRegex = /vertex\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s+([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)/g;
    const coords: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = vertexRegex.exec(text)) !== null) {
      coords.push(parseFloat(match[1]), parseFloat(match[2]), parseFloat(match[3]));
      if (coords.length === 9) {
        const i0 = addVertex(coords[0], coords[1], coords[2]);
        const i1 = addVertex(coords[3], coords[4], coords[5]);
        const i2 = addVertex(coords[6], coords[7], coords[8]);
        if (i0 !== i1 && i1 !== i2 && i2 !== i0) {
          indices.push(i0, i1, i2);
        }
        coords.length = 0;
      }
    }
    if (indices.length === 0) {
      throw new Error('Invalid or empty ASCII STL file');
    }
  }

  return normalizeMeshToOriginAndBed({
    name,
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  });
}
