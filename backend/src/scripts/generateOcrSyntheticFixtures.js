/**
 * Generates deterministic synthetic Indian-format passport fixtures (images + pure-JS JPEG->PDFs)
 * into a temporary directory outside the repository for Linux Docker OCR verification.
 *
 * Usage: node backend/src/scripts/generateOcrSyntheticFixtures.js --out-dir=<path>
 */

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { computeIcaoCheckDigit } from '../utils/mrzParser.js';

const outArg = process.argv.find((a) => a.startsWith('--out-dir='));
const OUT_DIR = path.resolve(outArg ? outArg.slice('--out-dir='.length) : path.join(process.env.TEMP || '/tmp', 'nimufly_ocr_fixtures'));
fs.mkdirSync(OUT_DIR, { recursive: true });

// Construct valid TD3 MRZ lines with genuine ICAO 9303 check digits
const PASSPORT_NUM = 'Z4829104';
const DOB_MRZ = '920514'; // 1992-05-14
const EXP_MRZ = '310809'; // 2031-08-09
const DOC_CHECK = computeIcaoCheckDigit(PASSPORT_NUM.padEnd(9, '<'));
const DOB_CHECK = computeIcaoCheckDigit(DOB_MRZ);
const EXP_CHECK = computeIcaoCheckDigit(EXP_MRZ);
const PERS_FIELD = '<<<<<<<<<<<<<<';
const PERS_CHECK = computeIcaoCheckDigit(PERS_FIELD);
const COMP_SRC = PASSPORT_NUM.padEnd(9, '<') + DOC_CHECK + DOB_MRZ + DOB_CHECK + EXP_MRZ + EXP_CHECK + PERS_FIELD + PERS_CHECK;
const COMP_CHECK = computeIcaoCheckDigit(COMP_SRC);

const MRZ_LINE1 = 'P<INDPATEL<<AARAV<RAJESH<<<<<<<<<<<<<<<<<<<<';
const MRZ_LINE2 = `${PASSPORT_NUM.padEnd(9, '<')}${DOC_CHECK}IND${DOB_MRZ}${DOB_CHECK}M${EXP_MRZ}${EXP_CHECK}${PERS_FIELD}${PERS_CHECK}${COMP_CHECK}`;
const BAD_DOC_CHECK = DOC_CHECK === '0' ? '1' : '0';
const INVALID_MRZ_LINE2 = `${PASSPORT_NUM.padEnd(9, '<')}${BAD_DOC_CHECK}IND${DOB_MRZ}${DOB_CHECK}M${EXP_MRZ}${EXP_CHECK}${PERS_FIELD}${PERS_CHECK}${COMP_CHECK}`;

const EXPECTED = {
  passportNumber: PASSPORT_NUM,
  surname: 'PATEL',
  givenNames: 'AARAV RAJESH',
  fullName: 'AARAV RAJESH PATEL',
  dateOfBirth: '1992-05-14',
  gender: 'Male',
  nationality: 'Indian',
  dateOfIssue: '2021-08-10',
  dateOfExpiry: '2031-08-09',
  placeOfBirth: 'AHMEDABAD GUJARAT',
  placeOfIssue: 'MUMBAI',
  fatherName: 'RAJESH KUMAR PATEL',
  motherName: 'MEENA DEVI PATEL',
  spouseName: 'PRIYA PATEL',
  address: '42 SUNRISE PARK ROAD NAVRANGPURA AHMEDABAD 380009 GUJARAT INDIA',
  fileNumber: 'BO1075492811021',
  oldPassportNumber: 'K1928374',
  mrzLine1: MRZ_LINE1,
  mrzLine2: MRZ_LINE2
};

function buildFrontSvg(line2 = MRZ_LINE2, extraSvg = '') {
  return `<svg width="1400" height="920" xmlns="http://www.w3.org/2000/svg">
  <rect width="100%" height="100%" fill="#f7f9fc"/>
  <rect x="30" y="25" width="1340" height="870" rx="18" fill="#ffffff" stroke="#cbd5e1" stroke-width="3"/>
  <text x="70" y="90" font-family="Arial, Helvetica, sans-serif" font-size="34" font-weight="bold" fill="#0f172a">REPUBLIC OF INDIA</text>
  <text x="1030" y="90" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="bold" fill="#0f172a">PASSPORT</text>
  <rect x="70" y="140" width="260" height="330" fill="#dbeafe" stroke="#94a3b8" stroke-width="2"/>
  <circle cx="200" cy="260" r="65" fill="#64748b"/>
  <rect x="120" y="340" width="160" height="100" rx="40" fill="#64748b"/>

  <text x="380" y="165" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#475569">Type / Code / Passport No.</text>
  <text x="380" y="205" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="bold" fill="#0f172a">P   IND   Passport No: ${PASSPORT_NUM}</text>

  <text x="380" y="255" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#475569">Surname</text>
  <text x="380" y="290" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="bold" fill="#0f172a">PATEL</text>

  <text x="380" y="340" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#475569">Given Name(s)</text>
  <text x="380" y="375" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="bold" fill="#0f172a">AARAV RAJESH</text>

  <text x="380" y="425" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#475569">Nationality: INDIAN</text>
  <text x="720" y="425" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#475569">Sex: M</text>
  <text x="900" y="425" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#475569">Date of Birth: 14/05/1992</text>

  <text x="380" y="485" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#475569">Place of Birth: AHMEDABAD GUJARAT</text>
  <text x="380" y="535" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#475569">Place of Issue: MUMBAI</text>

  <text x="380" y="595" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="bold" fill="#0f172a">Date of Issue: 10/08/2021</text>
  <text x="860" y="595" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="bold" fill="#0f172a">Date of Expiry: 09/08/2031</text>

  <rect x="55" y="685" width="1290" height="175" fill="#f1f5f9"/>
  <text x="75" y="755" font-family="Consolas, 'Courier New', monospace" font-size="34" letter-spacing="1.5" font-weight="bold" fill="#000000">${MRZ_LINE1.replace(/</g, '&lt;')}</text>
  <text x="75" y="820" font-family="Consolas, 'Courier New', monospace" font-size="34" letter-spacing="1.5" font-weight="bold" fill="#000000">${line2.replace(/</g, '&lt;')}</text>
  ${extraSvg}
</svg>`;
}

function buildBackSvg() {
  return `<svg width="1400" height="920" xmlns="http://www.w3.org/2000/svg">
  <rect width="100%" height="100%" fill="#f8fafc"/>
  <rect x="30" y="25" width="1340" height="870" rx="18" fill="#ffffff" stroke="#cbd5e1" stroke-width="3"/>
  <text x="70" y="90" font-family="Arial, Helvetica, sans-serif" font-size="32" font-weight="bold" fill="#0f172a">REPUBLIC OF INDIA — PASSPORT BACK</text>

  <text x="70" y="175" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="bold" fill="#0f172a">Name of Father: RAJESH KUMAR PATEL</text>
  <text x="70" y="245" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="bold" fill="#0f172a">Name of Mother: MEENA DEVI PATEL</text>
  <text x="70" y="315" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="bold" fill="#0f172a">Name of Spouse: PRIYA PATEL</text>

  <text x="70" y="400" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="bold" fill="#0f172a">Address:</text>
  <text x="70" y="445" font-family="Arial, Helvetica, sans-serif" font-size="24" fill="#0f172a">42 SUNRISE PARK ROAD NAVRANGPURA</text>
  <text x="70" y="490" font-family="Arial, Helvetica, sans-serif" font-size="24" fill="#0f172a">AHMEDABAD 380009 GUJARAT INDIA</text>

  <text x="70" y="590" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="bold" fill="#0f172a">Old Passport No: K1928374</text>
  <text x="70" y="655" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="bold" fill="#0f172a">File No: BO1075492811021</text>
  <text x="70" y="720" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="bold" fill="#0f172a">Place of Issue: MUMBAI</text>
  <text x="70" y="790" font-family="Consolas, 'Courier New', monospace" font-size="28" fill="#0f172a">${PASSPORT_NUM}</text>
</svg>`;
}

/**
 * Pure-JS valid %PDF-1.4 builder wrapping 1..N JPEG buffers cleanly as Image XObjects.
 */
function buildPdfFromJpegs(pages) {
  const chunks = [];
  const offsets = [0];
  let bytePos = 0;

  const pushStr = (s) => {
    const b = Buffer.from(s, 'latin1');
    chunks.push(b);
    bytePos += b.length;
  };
  const pushBuf = (b) => {
    chunks.push(b);
    bytePos += b.length;
  };
  const startObj = (id) => {
    offsets[id] = bytePos;
    pushStr(`${id} 0 obj\n`);
  };
  const endObj = () => pushStr('\nendobj\n');

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');
  startObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  const pageIds = pages.map((_, idx) => 3 + idx * 3);
  startObj(2);
  pushStr(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  endObj();

  pages.forEach((p, idx) => {
    const pageId = 3 + idx * 3;
    const contentId = pageId + 1;
    const imgId = pageId + 2;
    const w = 842;
    const h = Math.round((p.height / p.width) * w);

    startObj(pageId);
    pushStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    endObj();

    const streamStr = `q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ\n`;
    startObj(contentId);
    pushStr(`<< /Length ${Buffer.byteLength(streamStr, 'latin1')} >>\nstream\n${streamStr}endstream`);
    endObj();

    startObj(imgId);
    pushStr(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.buffer.length} >>\nstream\n`);
    pushBuf(p.buffer);
    pushStr('\nendstream');
    endObj();
  });

  const xrefPos = bytePos;
  pushStr(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

const frontSvg = buildFrontSvg();
const backSvg = buildBackSvg();

const frontJpg = await sharp(Buffer.from(frontSvg)).jpeg({ quality: 92 }).toBuffer();
const frontPng = await sharp(Buffer.from(frontSvg)).png().toBuffer();
const backJpg = await sharp(Buffer.from(backSvg)).jpeg({ quality: 92 }).toBuffer();
const highResJpg = await sharp(Buffer.from(frontSvg)).resize(3600, 2366).jpeg({ quality: 90 }).toBuffer();
const rotated90Jpg = await sharp(frontJpg).rotate(90).jpeg({ quality: 90 }).toBuffer();
const lowLightJpg = await sharp(frontJpg).modulate({ brightness: 0.45 }).jpeg({ quality: 88 }).toBuffer();
const blurryJpg = await sharp(frontJpg).blur(1.5).jpeg({ quality: 88 }).toBuffer();
const glareOverlay = `<rect x="420" y="690" width="220" height="165" fill="rgba(255,255,255,0.45)"/><circle cx="920" cy="360" r="140" fill="rgba(255,255,255,0.35)"/>`;
const glareNoiseJpg = await sharp(Buffer.from(buildFrontSvg(MRZ_LINE2, glareOverlay))).sharpen({ sigma: 0.8 }).jpeg({ quality: 72 }).toBuffer();
const invalidMrzJpg = await sharp(Buffer.from(buildFrontSvg(INVALID_MRZ_LINE2))).jpeg({ quality: 90 }).toBuffer();

const singlePdf = buildPdfFromJpegs([{ buffer: frontJpg, width: 1400, height: 920 }]);
const twoPagePdf = buildPdfFromJpegs([
  { buffer: frontJpg, width: 1400, height: 920 },
  { buffer: backJpg, width: 1400, height: 920 }
]);

fs.writeFileSync(path.join(OUT_DIR, 'front_clean.jpg'), frontJpg);
fs.writeFileSync(path.join(OUT_DIR, 'front_clean.png'), frontPng);
fs.writeFileSync(path.join(OUT_DIR, 'back_clean.jpg'), backJpg);
fs.writeFileSync(path.join(OUT_DIR, 'high_res.jpg'), highResJpg);
fs.writeFileSync(path.join(OUT_DIR, 'rotated_90.jpg'), rotated90Jpg);
fs.writeFileSync(path.join(OUT_DIR, 'low_light.jpg'), lowLightJpg);
fs.writeFileSync(path.join(OUT_DIR, 'blurry.jpg'), blurryJpg);
fs.writeFileSync(path.join(OUT_DIR, 'glare_noise.jpg'), glareNoiseJpg);
fs.writeFileSync(path.join(OUT_DIR, 'invalid_mrz.jpg'), invalidMrzJpg);
fs.writeFileSync(path.join(OUT_DIR, 'single_page.pdf'), singlePdf);
fs.writeFileSync(path.join(OUT_DIR, 'two_page.pdf'), twoPagePdf);
fs.writeFileSync(path.join(OUT_DIR, 'corrupted.jpg'), Buffer.from('NOT_A_VALID_JPEG_HEADER_000000'));
fs.writeFileSync(path.join(OUT_DIR, 'oversized_11mb.jpg'), Buffer.alloc(11 * 1024 * 1024, 0xff));
fs.writeFileSync(path.join(OUT_DIR, 'unsupported.txt'), Buffer.from('Unsupported plain text file content'));
fs.writeFileSync(path.join(OUT_DIR, 'expected.json'), JSON.stringify(EXPECTED, null, 2));

console.log('SYNTHETIC_FIXTURES_READY', OUT_DIR, {
  frontJpgKB: Math.round(frontJpg.length / 1024),
  highResJpgKB: Math.round(highResJpg.length / 1024),
  singlePdfKB: Math.round(singlePdf.length / 1024),
  twoPagePdfKB: Math.round(twoPagePdf.length / 1024),
  mrz1: MRZ_LINE1,
  mrz2: MRZ_LINE2
});
