// Renderer Karakter Kartun Explainer 2D/3D Hybrid (Gaya The Office Explainer)
// Dipakai bersama oleh Live Preview Canvas & Export MP4 Canvas agar hasilnya 100% identik.

export type CharacterStyleId = 'office_boy' | 'explorer_nusantara' | 'casual_hijab';

export interface CharacterRenderOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  isSpeaking: boolean;
  expression?: string;
  gesture?: string;
  badgeText?: string;
  characterStyle?: CharacterStyleId;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function drawExplainerCharacter({
  ctx,
  width,
  height,
  timeSec,
  isSpeaking,
  expression = 'curious',
  gesture = 'chin',
  badgeText = '',
  characterStyle = 'office_boy'
}: CharacterRenderOptions) {
  const scaleBase = Math.min(width, height) / 480;
  const cx = width * 0.5;
  // Posisi karakter di bagian tengah-bawah layar (di atas meja/foreground)
  const bob = isSpeaking ? Math.sin(timeSec * 6.5) * 2.5 * scaleBase : Math.sin(timeSec * 2.2) * 1.5 * scaleBase;
  const headRadius = 62 * scaleBase;
  const headY = height * 0.48 + bob;
  const bodyTopY = headY + headRadius * 0.88;

  // Warna baju sesuai preset karakter
  const jacketColor =
    characterStyle === 'explorer_nusantara'
      ? '#059669' // Hijau Zamrud Nusantara
      : characterStyle === 'casual_hijab'
      ? '#db2777' // Pink Hangat
      : '#eab308'; // Kuning Cerah khas Office Explainer
  const jacketShade =
    characterStyle === 'explorer_nusantara'
      ? '#047857'
      : characterStyle === 'casual_hijab'
      ? '#be185d'
      : '#ca8a04';

  ctx.save();

  // 1. KURSI / SANDARAN BELAKANG SEDERHANA
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3 * scaleBase;
  drawRoundedRect(ctx, cx - 54 * scaleBase, bodyTopY - 12 * scaleBase, 108 * scaleBase, 130 * scaleBase, 16 * scaleBase);
  ctx.fill();
  ctx.stroke();

  // 2. BADAN & JAKET / BAJU KARAKTER
  ctx.fillStyle = jacketColor;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3.5 * scaleBase;
  ctx.beginPath();
  ctx.moveTo(cx - 50 * scaleBase, bodyTopY + 120 * scaleBase);
  ctx.quadraticCurveTo(cx - 52 * scaleBase, bodyTopY, cx, bodyTopY);
  ctx.quadraticCurveTo(cx + 52 * scaleBase, bodyTopY, cx + 50 * scaleBase, bodyTopY + 120 * scaleBase);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Kerah & Lanyard ID Card (khas The Office Explainer!)
  ctx.fillStyle = jacketShade;
  ctx.beginPath();
  ctx.moveTo(cx - 18 * scaleBase, bodyTopY + 2 * scaleBase);
  ctx.lineTo(cx, bodyTopY + 26 * scaleBase);
  ctx.lineTo(cx + 18 * scaleBase, bodyTopY + 2 * scaleBase);
  ctx.closePath();
  ctx.fill();

  if (characterStyle === 'office_boy') {
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 3.5 * scaleBase;
    ctx.beginPath();
    ctx.moveTo(cx - 16 * scaleBase, bodyTopY + 4 * scaleBase);
    ctx.lineTo(cx - 4 * scaleBase, bodyTopY + 46 * scaleBase);
    ctx.lineTo(cx + 16 * scaleBase, bodyTopY + 4 * scaleBase);
    ctx.stroke();
  }

  // 3. HIJAB / RAMBUT BELAKANG (jika casual_hijab)
  if (characterStyle === 'casual_hijab') {
    ctx.fillStyle = '#f472b6';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 3.5 * scaleBase;
    ctx.beginPath();
    ctx.arc(cx, headY + 4 * scaleBase, headRadius + 10 * scaleBase, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // 4. KEPALA BULAT PUTIH (dengan gradasi shading halus 2.5D)
  const headGrad = ctx.createRadialGradient(
    cx - headRadius * 0.25,
    headY - headRadius * 0.25,
    headRadius * 0.2,
    cx,
    headY,
    headRadius
  );
  headGrad.addColorStop(0, '#ffffff');
  headGrad.addColorStop(0.78, '#f8fafc');
  headGrad.addColorStop(1, '#cbd5e1');

  ctx.fillStyle = headGrad;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 4 * scaleBase;
  ctx.beginPath();
  ctx.arc(cx, headY, headRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 5. RAMBUT / IKAT KEPALA
  if (characterStyle !== 'casual_hijab') {
    ctx.fillStyle = '#18181b';
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 2.5 * scaleBase;
    ctx.beginPath();
    ctx.arc(cx, headY - 4 * scaleBase, headRadius + 1.5 * scaleBase, Math.PI * 1.05, Math.PI * 1.95);
    // Poni zig-zag khas kartun explainer
    const bangs = 7;
    const startX = cx + headRadius * 0.96;
    const endX = cx - headRadius * 0.96;
    const step = (startX - endX) / bangs;
    for (let i = 0; i < bangs; i++) {
      const bx = startX - i * step;
      const midX = bx - step / 2;
      const by = headY - headRadius * 0.36;
      ctx.lineTo(midX, by + 11 * scaleBase);
      ctx.lineTo(bx - step, by - 2 * scaleBase);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Ikat kepala Nusantara jika preset explorer_nusantara
    if (characterStyle === 'explorer_nusantara') {
      ctx.fillStyle = '#b45309';
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 2.5 * scaleBase;
      drawRoundedRect(ctx, cx - headRadius * 0.92, headY - headRadius * 0.56, headRadius * 1.84, 14 * scaleBase, 6 * scaleBase);
      ctx.fill();
      ctx.stroke();
    }
  }

  // 6. MATA & KEDIPAN OTOMATIS (Blink setiap ~3.2 detik)
  const blinkCycle = timeSec % 3.2;
  const isBlinking = blinkCycle > 3.05;
  const eyeY = headY - 2 * scaleBase;
  const eyeOffsetX = 20 * scaleBase;
  const eyeRadiusX = 5.5 * scaleBase;
  const eyeRadiusY = expression === 'shocked' ? 8.5 * scaleBase : 7 * scaleBase;

  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3 * scaleBase;

  [-1, 1].forEach((dir) => {
    const ex = cx + dir * eyeOffsetX;
    if (isBlinking) {
      ctx.beginPath();
      ctx.moveTo(ex - 6 * scaleBase, eyeY);
      ctx.lineTo(ex + 6 * scaleBase, eyeY);
      ctx.stroke();
    } else if (expression === 'happy') {
      ctx.beginPath();
      ctx.arc(ex, eyeY + 2 * scaleBase, 6 * scaleBase, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, eyeRadiusX, eyeRadiusY, 0, 0, Math.PI * 2);
      ctx.fill();
      // Kilau mata kecil
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 1.5 * scaleBase, eyeY - 2 * scaleBase, 1.8 * scaleBase, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1e293b';
    }
  });

  // 7. ALIS EKSPRESIF
  ctx.strokeStyle = '#18181b';
  ctx.lineWidth = 3.8 * scaleBase;
  ctx.lineCap = 'round';
  const browY = eyeY - 15 * scaleBase;

  if (expression === 'curious' || expression === 'thinking') {
    // Alis kiri datar, alis kanan terangkat (persis thumbnail!)
    ctx.beginPath();
    ctx.moveTo(cx - eyeOffsetX - 8 * scaleBase, browY + 2 * scaleBase);
    ctx.lineTo(cx - eyeOffsetX + 8 * scaleBase, browY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx + eyeOffsetX - 8 * scaleBase, browY - 5 * scaleBase);
    ctx.quadraticCurveTo(cx + eyeOffsetX, browY - 10 * scaleBase, cx + eyeOffsetX + 8 * scaleBase, browY - 3 * scaleBase);
    ctx.stroke();
  } else if (expression === 'shocked') {
    [-1, 1].forEach((dir) => {
      const ex = cx + dir * eyeOffsetX;
      ctx.beginPath();
      ctx.arc(ex, browY - 2 * scaleBase, 8 * scaleBase, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    });
  } else if (expression === 'sad') {
    ctx.beginPath();
    ctx.moveTo(cx - eyeOffsetX - 8 * scaleBase, browY + 3 * scaleBase);
    ctx.lineTo(cx - eyeOffsetX + 8 * scaleBase, browY - 3 * scaleBase);
    ctx.moveTo(cx + eyeOffsetX - 8 * scaleBase, browY - 3 * scaleBase);
    ctx.lineTo(cx + eyeOffsetX + 8 * scaleBase, browY + 3 * scaleBase);
    ctx.stroke();
  } else {
    [-1, 1].forEach((dir) => {
      const ex = cx + dir * eyeOffsetX;
      ctx.beginPath();
      ctx.moveTo(ex - 8 * scaleBase, browY);
      ctx.lineTo(ex + 8 * scaleBase, browY);
      ctx.stroke();
    });
  }

  // 8. MULUT & LIP-SYNC ANIMASI BICARA
  const mouthY = headY + 24 * scaleBase;
  ctx.strokeStyle = '#18181b';
  ctx.fillStyle = '#991b1b';
  ctx.lineWidth = 3.2 * scaleBase;

  if (isSpeaking) {
    // Gerak mulut dinamis mengikuti waktu
    const mouthOpen = (Math.sin(timeSec * 18) * 0.5 + 0.5) * 9 * scaleBase + 2 * scaleBase;
    const mouthW = expression === 'shocked' ? 8 * scaleBase : 11 * scaleBase;
    ctx.beginPath();
    ctx.ellipse(cx + 2 * scaleBase, mouthY, mouthW, mouthOpen, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (expression === 'shocked') {
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + 2 * scaleBase, 6 * scaleBase, 8 * scaleBase, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (expression === 'happy') {
    ctx.beginPath();
    ctx.arc(cx, mouthY - 4 * scaleBase, 12 * scaleBase, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (expression === 'sad') {
    ctx.beginPath();
    ctx.arc(cx, mouthY + 10 * scaleBase, 10 * scaleBase, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
  } else {
    // Garis miring penasaran (persis thumbnail!)
    ctx.beginPath();
    ctx.moveTo(cx - 8 * scaleBase, mouthY + 2 * scaleBase);
    ctx.lineTo(cx + 10 * scaleBase, mouthY - 2 * scaleBase);
    ctx.stroke();
  }

  // 9. TANGAN STICKMAN EKSPRESIF (di atas foreground)
  const handBounce = isSpeaking ? Math.sin(timeSec * 8) * 4 * scaleBase : 0;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 5 * scaleBase;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (gesture === 'chin' || expression === 'curious' || expression === 'thinking') {
    // Tangan kanan menopang dagu (persis thumbnail!)
    ctx.beginPath();
    ctx.moveTo(cx + 38 * scaleBase, bodyTopY + 35 * scaleBase);
    ctx.quadraticCurveTo(cx + 55 * scaleBase, bodyTopY + 10 * scaleBase, cx + 10 * scaleBase, headY + headRadius * 0.72);
    ctx.stroke();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx + 10 * scaleBase, headY + headRadius * 0.72, 6 * scaleBase, 0, Math.PI * 2);
    ctx.fill();
  } else if (gesture === 'raised' || expression === 'shocked') {
    // Kedua tangan terangkat kaget/semangat
    [-1, 1].forEach((dir) => {
      ctx.beginPath();
      ctx.moveTo(cx + dir * 42 * scaleBase, bodyTopY + 25 * scaleBase);
      ctx.quadraticCurveTo(cx + dir * 82 * scaleBase, bodyTopY - 10 * scaleBase, cx + dir * 75 * scaleBase, headY + 10 * scaleBase + handBounce);
      ctx.stroke();
    });
  } else if (gesture === 'point') {
    // Tangan menunjuk ke atas/samping
    ctx.beginPath();
    ctx.moveTo(cx - 42 * scaleBase, bodyTopY + 30 * scaleBase);
    ctx.lineTo(cx - 78 * scaleBase, bodyTopY - 22 * scaleBase + handBounce);
    ctx.stroke();
  }

  // 10. FLOATING GOLDEN INFO BADGE DI ATAS KEPALA (seperti "8,5 JT" di referensi!)
  if (badgeText && badgeText.trim().length > 0) {
    const cleanBadge = badgeText.trim().toUpperCase();
    ctx.font = `900 ${Math.round(18 * scaleBase)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const textMetrics = ctx.measureText(cleanBadge);
    const badgeW = Math.max(96 * scaleBase, textMetrics.width + 32 * scaleBase);
    const badgeH = 38 * scaleBase;
    const badgeX = cx - badgeW / 2;
    const floatOffset = Math.sin(timeSec * 3.5) * 4 * scaleBase;
    const badgeY = headY - headRadius - 64 * scaleBase + floatOffset;

    // Garis melengkung tipis penghubung badge ke kepala
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2.2 * scaleBase;
    ctx.beginPath();
    ctx.moveTo(cx, badgeY + badgeH);
    ctx.quadraticCurveTo(cx - 6 * scaleBase, badgeY + badgeH + 14 * scaleBase, cx, headY - headRadius - 4 * scaleBase);
    ctx.stroke();

    // Kotak kuning emas gradasi
    const badgeGrad = ctx.createLinearGradient(badgeX, badgeY, badgeX, badgeY + badgeH);
    badgeGrad.addColorStop(0, '#fde047');
    badgeGrad.addColorStop(1, '#eab308');

    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 10 * scaleBase;
    ctx.fillStyle = badgeGrad;
    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 10 * scaleBase);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#854d0e';
    ctx.lineWidth = 2.5 * scaleBase;
    ctx.stroke();

    // Teks badge
    ctx.fillStyle = '#422006';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cleanBadge, cx, badgeY + badgeH / 2 + 1 * scaleBase);
  }

  ctx.restore();
}

export function drawExplainerSubtitle(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  textChunk: string
) {
  if (!textChunk) return;
  const scaleBase = Math.min(width, height) / 480;
  ctx.save();
  ctx.font = `900 ${Math.round(22 * scaleBase)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const subY = height * 0.78;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 6 * scaleBase;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.95)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 8 * scaleBase;
  ctx.strokeText(textChunk, width / 2, subY);

  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(textChunk, width / 2, subY);
  ctx.restore();
}
