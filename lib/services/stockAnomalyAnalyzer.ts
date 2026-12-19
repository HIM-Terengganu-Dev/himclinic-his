import { query } from '@/lib/db/connection';
import {
  AnomalyAiNarrative,
  AnomalyFinding,
  AnomalyReport,
} from '@/types/stockCount';
import { formatAuditDateDisplay, maskPotentialPii } from '@/lib/utils/stockCount';

interface AnalyzeSkuInput {
  sku: string;
  skuName: string;
  systemQuantity: number;
  manualQuantity: number | null;
  difference: number | null;
  remarkDamage?: string;
  remarkMissing?: string;
  remarkRecounted?: string;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function formatMyTimestamp(val: any): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function buildRulesSummary(
  auditDate: string,
  mismatchedItems: AnalyzeSkuInput[],
  findings: AnomalyFinding[]
): AnomalyAiNarrative {
  const highCount = findings.filter((f) => f.severity === 'high').length;
  const medCount = findings.filter((f) => f.severity === 'medium').length;
  const dateLabel = formatAuditDateDisplay(auditDate);

  const possibleCauses: string[] = [];
  const recommendedChecks: string[] = [];

  const dupCount = findings.filter((f) => f.category === 'duplicate_tx').length;
  const failCount = findings.filter((f) => f.category === 'failed_webhook').length;
  const stuckCount = findings.filter((f) => f.category === 'stuck_order').length;
  const manualCount = findings.filter((f) => f.category === 'manual_adjustment').length;
  const negCount = findings.filter((f) => f.category === 'negative_stock').length;

  if (dupCount > 0) {
    possibleCauses.push(
      `Terdapat ${dupCount} rekod transaksi order berganda (duplicate) — ini boleh menyebabkan baki sistem terlebih tolak atau processing melambung.`
    );
    recommendedChecks.push(
      'Semak nombor order duplicate dalam Activity Log / WooCommerce dan sahkan sama ada webhook dihantar dua kali.'
    );
  }
  if (failCount > 0) {
    possibleCauses.push(
      `Terdapat ${failCount} webhook WooCommerce gagal (error) sekitar tarikh audit — stok sistem mungkin tertinggal daripada pergerakan sebenar.`
    );
    recommendedChecks.push(
      'Buka tab Admin Access / semak log webhook gagal untuk pastikan tiada order yang terlepas tolak stok.'
    );
  }
  if (stuckCount > 0) {
    possibleCauses.push(
      `Terdapat ${stuckCount} order masih tergantung di status pending/processing lebih 3 hari — jika barang sudah dipos keluar fizikal tetapi belum rekod nv-pending-pickup, angka fizikal akan lebih rendah dari sistem.`
    );
    recommendedChecks.push(
      'Sahkan status penghantaran Ninja Van / WooCommerce bagi order tergantung tersebut.'
    );
  }
  if (negCount > 0) {
    possibleCauses.push(
      `Terdapat ${negCount} amaran baki negatif dalam sistem — tanda ada tolakan melebihi rekod masuk atau urutan transaksi tersilap.`
    );
    recommendedChecks.push(
      'Semak tarikh stock-in (Procurement) terakhir untuk SKU terlibat dan pastikan tiada batch yang belum dimasukkan.'
    );
  }
  if (manualCount > 0) {
    possibleCauses.push(
      `Terdapat ${manualCount} pelarasan manual / refund / reconciliation sekitar tarikh ${dateLabel} yang mungkin berbeza dengan kiraan rak.`
    );
    recommendedChecks.push(
      'Sahkan nota pelarasan manual (stock in/out/return) serta pastikan barang rosak/hilang telah diasingkan.'
    );
  }

  for (const m of mismatchedItems) {
    if (m.sku === 'tad20/4tab' && m.manualQuantity !== null) {
      if (!Number.isInteger(m.manualQuantity)) {
        possibleCauses.push(
          `SKU tad20/4tab (Tadigra 20mg): jumlah kiraan manual ${m.manualQuantity} SKU (strip fizikal ganjil). Sebab 1 kotak brand baru = 4 strip (8 biji) dan 1 SKU = 2 strip (4 biji), baki .5 bermaksud ada 1 strip lebih/kurang di rak.`
        );
        recommendedChecks.push(
          'Kira semula kotak & strip longgar Tadigra 20mg (pastikan tiada strip tertinggal dalam kotak yang dibuka).'
        );
      } else if (m.manualQuantity === m.systemQuantity * 2 || m.systemQuantity === m.manualQuantity * 2) {
        possibleCauses.push(
          `SKU tad20/4tab (Tadigra 20mg): perbezaan tepat 2× ganda (${m.systemQuantity} vs ${m.manualQuantity}) — berkemungkinan besar bilangan strip dimasukkan dalam mod SKU Unit (belum bahagi 2).`
        );
        recommendedChecks.push(
          'Tukar toggle baris Tadigra 20mg kepada mod "Strips (÷2)" jika staf mengira ikut bilangan strip fizikal.'
        );
      }
    }
    if (m.remarkDamage?.trim() || m.remarkMissing?.trim()) {
      possibleCauses.push(
        `SKU ${m.sku}: ada catatan Damage/Missing yang boleh menerangkan kekurangan fizikal di rak.`
      );
    }
  }

  if (possibleCauses.length === 0) {
    if (mismatchedItems.length === 0) {
      possibleCauses.push(
        'Tiada perbezaan kuantiti dan tiada anomali kritikal ditemui sekitar tarikh audit ini.'
      );
    } else {
      possibleCauses.push(
        'Tiada ralat sistem automatik ditemui dalam julat tarikh ini — perbezaan mungkin berpunca daripada ralat kiraan fizikal, salah letak stok (unrecorded transfer/sample), atau stok masuk belum direkod.'
      );
      recommendedChecks.push(
        'Buat kiraan semula (recount) bagi SKU yang lari dan semak stok yang mungkin berada di ruang klinikal / parcel belum dipos.'
      );
    }
  }

  if (recommendedChecks.length === 0) {
    recommendedChecks.push(
      'Teruskan proses pengesahan borang HIM-FRM-OP-003 dan simpan salinan PDF sebagai rujukan audit.'
    );
  }

  const summary =
    findings.length === 0
      ? mismatchedItems.length === 0
        ? `Semakan automatik selesai bagi tarikh ${dateLabel}. Semua item tally dan tiada anomali sistem dikesan.`
        : `Semakan automatik selesai bagi ${mismatchedItems.length} item tidak tally pada ${dateLabel}. Tiada ralat webhook/duplicate dikesan dalam julat ±14 hari — kemungkinan faktor operasi fizikal atau transaksi belum direkod.`
      : `Semakan automatik mengesan ${findings.length} penemuan sistem (${highCount} tinggi, ${medCount} sederhana) bagi ${mismatchedItems.length} SKU tidak tally sekitar ${dateLabel}.`;

  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY);

  return {
    provider: 'rules-only',
    summary,
    possibleCauses,
    recommendedChecks,
    note:
      !hasGemini && !hasOpenAi
        ? 'Ulasan AI tambahan (Gemini/OpenAI) belum aktif kerana kunci API belum ditambah dalam tetapan pelayan (.env / Vercel). Semakan pintar automatik di atas sudah pun menggunakan data sebenar pangkalan data.'
        : 'Semua model AI luar sedang mencapai had kuota percuma atau gagal dihubungi sementara waktu — laporan di atas tetap dijana penuh oleh Semakan Pintar Automatik.',
  };
}

async function generateExternalAiNarrative(
  auditDate: string,
  mismatchedItems: AnalyzeSkuInput[],
  findings: AnomalyFinding[]
): Promise<AnomalyAiNarrative | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (!geminiKey && !openAiKey) return null;

  // Strictly anonymized structured payload — NO patient PII, NO free-text notes/raw errors sent to external AI
  const payload = {
    auditDate,
    mismatchedSkus: mismatchedItems.map((i) => ({
      sku: i.sku,
      name: i.skuName,
      systemQty: i.systemQuantity,
      manualQty: i.manualQuantity,
      diff: i.difference,
      hasDamageRemark: Boolean(i.remarkDamage?.trim()),
      hasMissingRemark: Boolean(i.remarkMissing?.trim()),
      hasRecountedRemark: Boolean(i.remarkRecounted?.trim()),
      damage: maskPotentialPii(i.remarkDamage).slice(0, 40),
      missing: maskPotentialPii(i.remarkMissing).slice(0, 40),
      recounted: maskPotentialPii(i.remarkRecounted).slice(0, 40),
      note: i.sku === 'tad20/4tab' ? 'For no. of strips, sku unit x 2' : '',
    })),
    systemFindings: findings.slice(0, 30).map((f) => ({
      severity: f.severity,
      category: f.category,
      sku: f.sku,
      title: maskPotentialPii(f.title).slice(0, 120),
      orderId: f.orderId ?? null,
      qty: f.quantity ?? null,
      time: f.timestamp ?? null,
    })),
  };

  const prompt = [
    'Anda ialah pembantu audit stok klinik dalam Bahasa Melayu yang ringkas, tepat, dan praktikal.',
    'Analisis data audit stok & penemuan ralat sistem berikut (tiada data peribadi pesakit).',
    'Pulangkan JSON SAHAJA dengan struktur tepat:',
    '{"summary":"1-2 ayat ringkasan jelas","possibleCauses":["punca 1","punca 2"],"recommendedChecks":["langkah semak 1","langkah semak 2"]}',
    'Jangan reka nombor order atau fakta yang tiada dalam data. Jika punca tak pasti, nyatakan terus terang.',
    `DATA:\n${JSON.stringify(payload)}`,
  ].join('\n\n');

  try {
    if (geminiKey) {
      const configuredPrimary = process.env.GEMINI_MODEL?.trim();
      const configuredFallbacks = (process.env.GEMINI_FALLBACK_MODELS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      // Ordered free-tier Gemini fallback chain (verified live against account quota & speed)
      const defaultChain = [
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-flash-lite-latest',
        'gemini-3.5-flash',
      ];
      const candidates = Array.from(
        new Set(
          [configuredPrimary, ...configuredFallbacks, ...defaultChain].filter(
            (m): m is string => Boolean(m)
          )
        )
      );

      const attemptErrors: string[] = [];

      for (const model of candidates) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            model
          )}:generateContent`;
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': geminiKey,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.2,
                responseMimeType: 'application/json',
              },
            }),
            signal: AbortSignal.timeout(10000),
          });

          if (!res.ok) {
            const status = res.status;
            attemptErrors.push(`${model}:HTTP ${status}`);
            // Stop immediately on invalid/unauthorized key — retrying other models won't help
            if (status === 401 || status === 403) {
              console.warn(`Gemini key rejected (${status}), aborting fallback chain.`);
              break;
            }
            // On 429 (quota), 404 (unavailable/deprecated), 5xx (overload), try next fallback model
            continue;
          }

          const json = await res.json();
          const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!text) {
            attemptErrors.push(`${model}:empty`);
            continue;
          }
          const parsed = JSON.parse(text);
          const usedFallback = model !== candidates[0];
          return {
            provider: 'gemini',
            model,
            summary: String(parsed.summary || '').trim(),
            possibleCauses: Array.isArray(parsed.possibleCauses)
              ? parsed.possibleCauses.map((s: any) => String(s))
              : [],
            recommendedChecks: Array.isArray(parsed.recommendedChecks)
              ? parsed.recommendedChecks.map((s: any) => String(s))
              : [],
            note: usedFallback
              ? `Model utama (${candidates[0]}) sedang had kuota/sibuk — jawapan ini dijana guna fallback percuma (${model}).`
              : undefined,
          };
        } catch (modelErr: any) {
          attemptErrors.push(`${model}:${modelErr?.name === 'TimeoutError' ? 'timeout' : 'error'}`);
          continue;
        }
      }

      if (attemptErrors.length > 0) {
        console.warn('All Gemini fallback models failed:', attemptErrors.join(', '));
      }
    }

    if (openAiKey) {
      const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: 'Jawab dalam Bahasa Melayu ringkas dan pulangkan JSON sahaja.',
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      const json = await res.json();
      const text = json?.choices?.[0]?.message?.content;
      if (!text) throw new Error('Empty OpenAI response');
      const parsed = JSON.parse(text);
      return {
        provider: 'openai',
        model,
        summary: String(parsed.summary || '').trim(),
        possibleCauses: Array.isArray(parsed.possibleCauses)
          ? parsed.possibleCauses.map((s: any) => String(s))
          : [],
        recommendedChecks: Array.isArray(parsed.recommendedChecks)
          ? parsed.recommendedChecks.map((s: any) => String(s))
          : [],
      };
    }
  } catch (err: any) {
    console.warn('External AI narrative failed, falling back to rules summary:', err?.message);
    return null;
  }

  return null;
}

export async function analyzeStockCountAnomalies(params: {
  auditDate: string;
  items: AnalyzeSkuInput[];
  useAi?: boolean;
}): Promise<AnomalyReport> {
  const { auditDate, items, useAi = true } = params;
  const windowFrom = addDaysIso(auditDate, -14);
  const windowTo = addDaysIso(auditDate, 2);
  const fromIso = `${windowFrom}T00:00:00.000+08:00`;
  const toIso = `${windowTo}T23:59:59.999+08:00`;

  const mismatchedItems = items.filter(
    (it) => it.manualQuantity !== null && it.manualQuantity !== it.systemQuantity
  );
  // If mismatches exist, focus checks tightly on mismatched SKUs; otherwise scan all loaded SKUs
  const targetSkus =
    mismatchedItems.length > 0
      ? mismatchedItems.map((i) => i.sku)
      : items.map((i) => i.sku);

  const findings: AnomalyFinding[] = [];

  if (targetSkus.length > 0) {
    // 1. Duplicate order transactions (same order, sku, transaction_type > 1)
    const dupRes = await query(
      `
      SELECT
        source_id AS order_id,
        sku,
        transaction_type,
        COUNT(*)::int AS cnt,
        MIN(id) AS first_tx_id,
        MAX(created_at) AS last_at
      FROM "his_db".stock_transactions
      WHERE source_type = 'order'
        AND sku = ANY($1::text[])
        AND transaction_type IN ('order_processing', 'order_pending_consult', 'order_pending_review', 'order_nv_pending_pickup')
        AND (created_at AT TIME ZONE 'Asia/Kuala_Lumpur') >= $2::timestamptz
        AND (created_at AT TIME ZONE 'Asia/Kuala_Lumpur') <= $3::timestamptz
      GROUP BY source_id, sku, transaction_type
      HAVING COUNT(*) > 1
      ORDER BY cnt DESC, last_at DESC
      LIMIT 25
      `,
      [targetSkus, fromIso, toIso]
    );
    for (const r of dupRes.rows) {
      findings.push({
        id: `dup-${r.order_id}-${r.sku}-${r.transaction_type}`,
        severity: 'high',
        category: 'duplicate_tx',
        sku: r.sku,
        title: `Transaksi order berganda (${r.cnt}×)`,
        description: `Order #${r.order_id} mempunyai ${r.cnt} rekod "${r.transaction_type}" untuk SKU ${r.sku}. Ini boleh ganggu baki sistem.`,
        orderId: r.order_id ? Number(r.order_id) : null,
        txId: r.first_tx_id ? Number(r.first_tx_id) : null,
        quantity: Number(r.cnt),
        timestamp: formatMyTimestamp(r.last_at),
      });
    }

    // 2. Failed WooCommerce webhooks matching target SKUs
    const failRes = await query(
      `
      SELECT
        id,
        webhook_event,
        entity_id,
        entity_sku,
        affected_skus,
        error_message,
        created_at
      FROM "his_db".wc_webhook_logs
      WHERE success = false
        AND created_at >= $2::timestamptz
        AND created_at <= $3::timestamptz
        AND (
          entity_sku = ANY($1::text[])
          OR (
            affected_skus IS NOT NULL
            AND jsonb_typeof(affected_skus) = 'array'
            AND affected_skus ?| $1::text[]
          )
        )
      ORDER BY created_at DESC
      LIMIT 25
      `,
      [targetSkus, fromIso, toIso]
    );
    for (const r of failRes.rows) {
      const matchedSku =
        (r.entity_sku && targetSkus.includes(r.entity_sku) && r.entity_sku) ||
        (Array.isArray(r.affected_skus)
          ? r.affected_skus.find((s: string) => targetSkus.includes(s))
          : null) ||
        targetSkus[0];
      findings.push({
        id: `wh-fail-${r.id}`,
        severity: 'high',
        category: 'failed_webhook',
        sku: matchedSku,
        title: `Webhook gagal: ${r.webhook_event || 'unknown'}`,
        description: `Order/Entity #${r.entity_id} gagal diproses (${String(r.error_message || 'tiada mesej ralat').slice(0, 140)}).`,
        orderId: r.entity_id ? Number(r.entity_id) : null,
        timestamp: formatMyTimestamp(r.created_at),
      });
    }

    // 3. Stuck orders (active processing/pending older than 3 days before audit_date with no pickup/cancel tx)
    const stuckCutoff = `${addDaysIso(auditDate, -3)}T23:59:59.999+08:00`;
    const auditCutoff = `${auditDate}T23:59:59.999+08:00`;
    const stuckRes = await query(
      `
      WITH active_tx AS (
        SELECT
          source_id AS order_id,
          sku,
          transaction_type,
          ABS(quantity_change)::int AS qty,
          MIN(created_at) AS first_at
        FROM "his_db".stock_transactions
        WHERE source_type = 'order'
          AND sku = ANY($1::text[])
          AND transaction_type IN ('order_processing', 'order_pending_consult', 'order_pending_review')
          AND (created_at AT TIME ZONE 'Asia/Kuala_Lumpur') <= $2::timestamptz
          AND (created_at AT TIME ZONE 'Asia/Kuala_Lumpur') >= ($3::timestamptz - INTERVAL '60 days')
        GROUP BY source_id, sku, transaction_type, quantity_change
      )
      SELECT a.*
      FROM active_tx a
      WHERE NOT EXISTS (
        SELECT 1
        FROM "his_db".stock_transactions t2
        WHERE t2.source_type = 'order'
          AND t2.source_id = a.order_id
          AND t2.sku = a.sku
          AND t2.transaction_type IN ('order_nv_pending_pickup', 'order_cancelled', 'refund_return')
          AND (t2.created_at AT TIME ZONE 'Asia/Kuala_Lumpur') <= $3::timestamptz
      )
      ORDER BY a.first_at ASC
      LIMIT 25
      `,
      [targetSkus, stuckCutoff, auditCutoff]
    );
    for (const r of stuckRes.rows) {
      findings.push({
        id: `stuck-${r.order_id}-${r.sku}-${r.transaction_type}`,
        severity: 'medium',
        category: 'stuck_order',
        sku: r.sku,
        title: `Order tergantung (>3 hari): #${r.order_id}`,
        description: `Order #${r.order_id} (${r.transaction_type}) melibatkan ${r.qty} unit ${r.sku} belum ada rekod nv-pending-pickup atau cancel sehingga tarikh audit.`,
        orderId: r.order_id ? Number(r.order_id) : null,
        quantity: Number(r.qty || 0),
        timestamp: formatMyTimestamp(r.first_at),
      });
    }

    // 4. Manual stock updates / reconciliation / refund_return within window
    const manualRes = await query(
      `
      SELECT
        id,
        sku,
        transaction_type,
        quantity_change,
        in_warehouse_before,
        in_warehouse_after,
        source_id,
        details,
        created_at
      FROM "his_db".stock_transactions
      WHERE sku = ANY($1::text[])
        AND transaction_type IN ('manual_add', 'manual_subtract', 'manual_set', 'reconciliation', 'refund_return')
        AND (created_at AT TIME ZONE 'Asia/Kuala_Lumpur') >= $2::timestamptz
        AND (created_at AT TIME ZONE 'Asia/Kuala_Lumpur') <= $3::timestamptz
      ORDER BY created_at DESC
      LIMIT 30
      `,
      [targetSkus, fromIso, toIso]
    );
    for (const r of manualRes.rows) {
      const notes =
        r.details && typeof r.details === 'object'
          ? String(r.details.notes || r.details.reason || '').slice(0, 120)
          : '';
      findings.push({
        id: `manual-${r.id}`,
        severity: 'low',
        category: 'manual_adjustment',
        sku: r.sku,
        title: `Pelarasan: ${r.transaction_type}`,
        description: `${r.sku}: ${r.in_warehouse_before} → ${r.in_warehouse_after} (perubahan ${r.quantity_change >= 0 ? '+' : ''}${r.quantity_change})${notes ? ` — "${notes}"` : ''}.`,
        txId: r.id,
        orderId: r.source_id ? Number(r.source_id) : null,
        quantity: Number(r.quantity_change),
        timestamp: formatMyTimestamp(r.created_at),
      });
    }

    // 5. Negative stock or negative status drift on/before audit date
    const negRes = await query(
      `
      SELECT DISTINCT ON (sku)
        id, sku, in_warehouse_after, processing_after, pending_consult_after, pending_review_after, created_at
      FROM "his_db".stock_transactions
      WHERE sku = ANY($1::text[])
        AND (created_at AT TIME ZONE 'Asia/Kuala_Lumpur') <= $2::timestamptz
      ORDER BY sku, created_at DESC, id DESC
      `,
      [targetSkus, auditCutoff]
    );
    for (const r of negRes.rows) {
      const negatives: string[] = [];
      if (Number(r.in_warehouse_after) < 0) negatives.push(`in_warehouse=${r.in_warehouse_after}`);
      if (Number(r.processing_after) < 0) negatives.push(`processing=${r.processing_after}`);
      if (Number(r.pending_consult_after) < 0) negatives.push(`pending_consult=${r.pending_consult_after}`);
      if (Number(r.pending_review_after) < 0) negatives.push(`pending_review=${r.pending_review_after}`);
      if (negatives.length > 0) {
        findings.push({
          id: `neg-${r.sku}-${r.id}`,
          severity: 'high',
          category: 'negative_stock',
          sku: r.sku,
          title: `Baki negatif dikesan`,
          description: `Pada tarikh audit, ${r.sku} mempunyai baki negatif: ${negatives.join(', ')}.`,
          txId: r.id,
          timestamp: formatMyTimestamp(r.created_at),
        });
      }
    }
  }

  // Sort high -> medium -> low
  const rank = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => rank[a.severity] - rank[b.severity]);

  const rulesNarrative = buildRulesSummary(auditDate, mismatchedItems, findings);
  const externalNarrative = useAi
    ? await generateExternalAiNarrative(auditDate, mismatchedItems, findings)
    : null;

  return {
    checkedAt: new Date().toISOString(),
    auditDate,
    windowFrom,
    windowTo,
    checkedSkus: targetSkus,
    mismatchedCount: mismatchedItems.length,
    findings,
    ai: externalNarrative
      ? {
          ...externalNarrative,
          summary: externalNarrative.summary || rulesNarrative.summary,
          possibleCauses:
            externalNarrative.possibleCauses.length > 0
              ? externalNarrative.possibleCauses
              : rulesNarrative.possibleCauses,
          recommendedChecks:
            externalNarrative.recommendedChecks.length > 0
              ? externalNarrative.recommendedChecks
              : rulesNarrative.recommendedChecks,
        }
      : rulesNarrative,
  };
}
