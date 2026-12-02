import { strToU8, zipSync } from 'fflate';
import { triangleNormalAndArea } from './math3d.ts';
import type { CadMesh } from './types.ts';

function escapeXml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * Exports a CadMesh as standard Binary STL (millimeters, Z-up).
 */
export function exportBinaryStl(mesh: CadMesh, headerText = 'PrintXrayCAD Binary STL (mm)'): Uint8Array {
  const { positions, indices } = mesh;
  const triCount = (indices.length / 3) | 0;
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const headerBytes = new TextEncoder().encode(headerText.slice(0, 79));
  bytes.set(headerBytes, 0);
  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const ia = indices[t * 3] * 3;
    const ib = indices[t * 3 + 1] * 3;
    const ic = indices[t * 3 + 2] * 3;

    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];

    const { nx, ny, nz } = triangleNormalAndArea(ax, ay, az, bx, by, bz, cx, cy, cz);

    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);

    view.setFloat32(offset + 12, ax, true);
    view.setFloat32(offset + 16, ay, true);
    view.setFloat32(offset + 20, az, true);

    view.setFloat32(offset + 24, bx, true);
    view.setFloat32(offset + 28, by, true);
    view.setFloat32(offset + 32, bz, true);

    view.setFloat32(offset + 36, cx, true);
    view.setFloat32(offset + 40, cy, true);
    view.setFloat32(offset + 44, cz, true);

    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return bytes;
}

/**
 * Exports a CadMesh as an OPC ZIP `.3mf` package compatible with Bambu Studio, PrusaSlicer, and Cura.
 */
export function exportThreeMf(mesh: CadMesh, partName = 'PrintXrayCAD Part'): Uint8Array {
  const { positions, indices } = mesh;
  const vertexCount = (positions.length / 3) | 0;
  const triCount = (indices.length / 3) | 0;

  const vertexLines: string[] = [];
  for (let v = 0; v < vertexCount; v++) {
    const x = positions[v * 3].toFixed(4);
    const y = positions[v * 3 + 1].toFixed(4);
    const z = positions[v * 3 + 2].toFixed(4);
    vertexLines.push(`          <vertex x="${x}" y="${y}" z="${z}" />`);
  }

  const triLines: string[] = [];
  for (let t = 0; t < triCount; t++) {
    triLines.push(
      `          <triangle v1="${indices[t * 3]}" v2="${indices[t * 3 + 1]}" v3="${
        indices[t * 3 + 2]
      }" />`,
    );
  }

  const safeTitle = escapeXml(partName);

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
</Types>
`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>
`;

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Title">${safeTitle}</metadata>
  <metadata name="Application">PrintXrayCAD</metadata>
  <resources>
    <object id="1" type="model" name="${safeTitle}">
      <mesh>
        <vertices>
${vertexLines.join('\n')}
        </vertices>
        <triangles>
${triLines.join('\n')}
        </triangles>
      </mesh>
    </object>
  </resources>
  <build>
    <item objectid="1" />
  </build>
</model>
`;

  return zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypesXml),
      '_rels/.rels': strToU8(relsXml),
      '3D/3dmodel.model': strToU8(modelXml),
    },
    { level: 6 },
  );
}
