import { pool, query } from './connection';
import {
  AnomalyReport,
  ManualInputUnit,
  StockCountDefaultSlot,
  StockCountDefaults,
  StockCountItem,
  StockCountSession,
  StockCountSnapshotRow,
  StockCountStatus,
} from '@/types/stockCount';
import {
  getSkuAuditNote,
  normalizeManualCount,
  roundQty,
  toEndOfDayGMT8Iso,
} from '@/lib/utils/stockCount';

function formatPgDate(val: any): string | null {
  if (!val) return null;
  if (typeof val === 'string') {
    const m = val.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
  }
  if (val instanceof Date) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kuala_Lumpur',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(val);
  }
  return String(val).slice(0, 10);
}

function mapSessionRow(row: any): StockCountSession {
  return {
    id: row.id,
    docNo: row.doc_no,
    revision: row.revision,
    originDate: row.origin_date,
    effectiveDate: row.effective_date,
    copyNo: row.copy_no || '',
    auditDate: formatPgDate(row.audit_date) || '',
    auditorName: row.auditor_name || '',
    location: row.location || '',
    status: row.status as StockCountStatus,
    totalSkus: Number(row.total_skus || 0),
    countedSkus: Number(row.counted_skus || 0),
    mismatchedSkus: Number(row.mismatched_skus || 0),
    checkedByName: row.checked_by_name || '',
    checkedBySignature: row.checked_by_signature || null,
    checkedByDate: formatPgDate(row.checked_by_date),
    checkedByUserId: row.checked_by_user_id ?? null,
    verifiedByName: row.verified_by_name || '',
    verifiedBySignature: row.verified_by_signature || null,
    verifiedByDate: formatPgDate(row.verified_by_date),
    verifiedByUserId: row.verified_by_user_id ?? null,
    aiAnalysis: row.ai_analysis || null,
    createdBy: row.created_by ?? null,
    createdByName: row.created_by_name || null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedBy: row.updated_by ?? null,
    updatedByName: row.updated_by_name || null,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function mapItemRow(row: any): StockCountItem {
  return {
    id: row.id,
    sessionId: row.session_id,
    singleSkuId: row.single_sku_id ?? null,
    sku: row.sku,
    skuName: row.sku_name,
    skuNote: row.sku_note || '',
    systemQuantity: Number(row.system_quantity ?? 0),
    manualQuantity:
      row.manual_quantity === null || row.manual_quantity === undefined
        ? null
        : roundQty(Number(row.manual_quantity)),
    manualInputUnit: (row.manual_input_unit === 'strips' ? 'strips' : 'sku') as ManualInputUnit,
    manualRawCount:
      row.manual_raw_count === null || row.manual_raw_count === undefined
        ? null
        : roundQty(Number(row.manual_raw_count)),
    difference:
      row.difference === null || row.difference === undefined
        ? null
        : roundQty(Number(row.difference)),
    remarkDamage: row.remark_damage || '',
    remarkMissing: row.remark_missing || '',
    remarkRecounted: row.remark_recounted || '',
    sortOrder: Number(row.sort_order ?? 0),
    hasHistoryOnDate: row.has_history_on_date !== false,
  };
}

/**
 * Pull physical warehouse stock (`in_warehouse_after`) for all active (non-hidden) single SKUs
 * as of end-of-day (23:59:59.999 GMT+8) on the chosen `auditDate`.
 * Mirrors getAllCurrentStock ordering: ORDER BY created_at DESC, id DESC.
 */
export async function getStockSnapshotByDate(
  auditDate: string,
  includeHidden = false
): Promise<StockCountSnapshotRow[]> {
  const cutoffIso = toEndOfDayGMT8Iso(auditDate);

  const result = await query(
    `
    SELECT
      ss.id AS single_sku_id,
      ss.sku,
      ss.name AS sku_name,
      tx.in_warehouse_after,
      tx.created_at AS last_tx_at
    FROM "his_db".single_skus ss
    LEFT JOIN LATERAL (
      SELECT
        st.in_warehouse_after,
        st.created_at
      FROM "his_db".stock_transactions st
      WHERE st.sku = ss.sku
        AND (st.created_at AT TIME ZONE 'Asia/Kuala_Lumpur') <= $1::timestamptz
      ORDER BY st.created_at DESC, st.id DESC
      LIMIT 1
    ) tx ON TRUE
    WHERE ($2::boolean = true OR (COALESCE(ss.hidden, false) = false AND LOWER(COALESCE(ss.description, '')) <> 'dummy sku'))
    ORDER BY ss.name ASC, ss.sku ASC
    `,
    [cutoffIso, includeHidden]
  );

  return result.rows.map((row: any) => ({
    singleSkuId: row.single_sku_id,
    sku: row.sku,
    skuName: row.sku_name,
    skuNote: getSkuAuditNote(row.sku),
    systemQuantity: row.in_warehouse_after === null || row.in_warehouse_after === undefined ? 0 : Number(row.in_warehouse_after),
    hasHistoryOnDate: row.last_tx_at !== null && row.last_tx_at !== undefined,
    lastTxAt: row.last_tx_at ? (row.last_tx_at instanceof Date ? row.last_tx_at.toISOString() : String(row.last_tx_at)) : null,
  }));
}

export async function listStockCountSessions(limit = 50): Promise<StockCountSession[]> {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
  const result = await query(
    `
    SELECT
      s.id,
      s.doc_no,
      s.revision,
      s.origin_date,
      s.effective_date,
      s.copy_no,
      s.audit_date,
      s.auditor_name,
      s.location,
      s.status,
      s.total_skus,
      s.counted_skus,
      s.mismatched_skus,
      s.checked_by_name,
      NULL::text AS checked_by_signature,
      s.checked_by_date,
      s.checked_by_user_id,
      s.verified_by_name,
      NULL::text AS verified_by_signature,
      s.verified_by_date,
      s.verified_by_user_id,
      NULL::jsonb AS ai_analysis,
      s.created_by,
      u1.name AS created_by_name,
      s.created_at,
      s.updated_by,
      u2.name AS updated_by_name,
      s.updated_at
    FROM "his_db".stock_count_sessions s
    LEFT JOIN "his_db".users u1 ON s.created_by = u1.id
    LEFT JOIN "his_db".users u2 ON s.updated_by = u2.id
    ORDER BY s.audit_date DESC, s.updated_at DESC, s.id DESC
    LIMIT $1
    `,
    [safeLimit]
  );

  return result.rows.map(mapSessionRow);
}

export async function getStockCountSessionById(id: number): Promise<StockCountSession | null> {
  const sessionRes = await query(
    `
    SELECT
      s.*,
      u1.name AS created_by_name,
      u2.name AS updated_by_name
    FROM "his_db".stock_count_sessions s
    LEFT JOIN "his_db".users u1 ON s.created_by = u1.id
    LEFT JOIN "his_db".users u2 ON s.updated_by = u2.id
    WHERE s.id = $1
    `,
    [id]
  );

  if (sessionRes.rows.length === 0) return null;

  const itemsRes = await query(
    `
    SELECT *
    FROM "his_db".stock_count_items
    WHERE session_id = $1
    ORDER BY sort_order ASC, id ASC
    `,
    [id]
  );

  const session = mapSessionRow(sessionRes.rows[0]);
  session.items = itemsRes.rows.map(mapItemRow);
  return session;
}

export interface SaveSessionInput {
  auditDate: string;
  auditorName: string;
  location: string;
  copyNo: string;
  status: StockCountStatus;
  checkedByName: string;
  checkedBySignature: string | null;
  checkedByDate: string | null;
  verifiedByName?: string;
  verifiedBySignature?: string | null;
  verifiedByDate?: string | null;
  aiAnalysis?: AnomalyReport | null;
  items: Array<{
    sku: string;
    manualQuantity: number | null;
    manualInputUnit?: ManualInputUnit;
    manualRawCount?: number | null;
    remarkDamage: string;
    remarkMissing: string;
    remarkRecounted: string;
    sortOrder: number;
  }>;
  userId: number;
  canApprove: boolean;
}

/**
 * Recompute authoritative system_quantity values on the server from stock_transactions
 * so clients can never tamper with System Quantity.
 */
async function resolveAuthoritativeItems(
  auditDate: string,
  submittedItems: SaveSessionInput['items'],
  existingLockedMap?: Map<string, StockCountItem>
): Promise<StockCountItem[]> {
  // Always compute snapshot for requested SKUs on auditDate (include hidden in case user had previously included one)
  const snapshotRows = await getStockSnapshotByDate(auditDate, true);
  const snapshotMap = new Map(snapshotRows.map((r) => [r.sku, r]));

  const resolved: StockCountItem[] = [];
  const seen = new Set<string>();

  for (let idx = 0; idx < submittedItems.length; idx++) {
    const raw = submittedItems[idx];
    const sku = raw.sku.trim();
    if (!sku || seen.has(sku)) continue;
    seen.add(sku);

    // If updating an existing session whose auditDate did not change, keep its locked snapshot
    const locked = existingLockedMap?.get(sku);
    const snap = snapshotMap.get(sku);

    if (!locked && !snap) {
      // Unknown SKU ignored safely
      continue;
    }

    const systemQuantity = locked ? locked.systemQuantity : snap!.systemQuantity;
    const rawCandidate =
      raw.manualRawCount !== undefined ? raw.manualRawCount : raw.manualQuantity;
    const normalized = normalizeManualCount({
      sku,
      inputUnit: raw.manualInputUnit,
      rawCount: rawCandidate,
    });
    const manualQuantity = normalized.manualQuantity;
    const difference =
      manualQuantity === null ? null : roundQty(manualQuantity - systemQuantity);

    resolved.push({
      singleSkuId: locked ? locked.singleSkuId : snap!.singleSkuId,
      sku,
      skuName: locked ? locked.skuName : snap!.skuName,
      skuNote: locked ? locked.skuNote : snap!.skuNote || getSkuAuditNote(sku),
      systemQuantity,
      manualQuantity,
      manualInputUnit: normalized.manualInputUnit,
      manualRawCount: normalized.manualRawCount,
      difference,
      remarkDamage: raw.remarkDamage || '',
      remarkMissing: raw.remarkMissing || '',
      remarkRecounted: raw.remarkRecounted || '',
      sortOrder: Number.isFinite(raw.sortOrder) ? raw.sortOrder : idx,
      hasHistoryOnDate: locked ? locked.hasHistoryOnDate : snap!.hasHistoryOnDate,
    });
  }

  if (resolved.length === 0) {
    throw new Error('Tiada SKU sah ditemui untuk disimpan dalam borang Stock Count.');
  }

  return resolved;
}

export async function createStockCountSession(input: SaveSessionInput): Promise<StockCountSession> {
  if (!pool) throw new Error('Database not configured');
  const client = await pool.connect();

  try {
    await client.query("SET timezone = 'Asia/Kuala_Lumpur'");
    const resolvedItems = await resolveAuthoritativeItems(input.auditDate, input.items);

    const countedSkus = resolvedItems.filter((i) => i.manualQuantity !== null).length;
    const mismatchedSkus = resolvedItems.filter(
      (i) => i.manualQuantity !== null && i.difference !== 0
    ).length;

    const allowApproveFields = input.canApprove;
    const effectiveStatus: StockCountStatus =
      input.status === 'approved' && allowApproveFields
        ? 'approved'
        : input.status === 'submitted' || input.status === 'approved'
        ? 'submitted'
        : 'draft';

    const verifiedName = allowApproveFields ? input.verifiedByName || '' : '';
    const verifiedSig = allowApproveFields ? input.verifiedBySignature || null : null;
    const verifiedDate = allowApproveFields ? input.verifiedByDate || null : null;
    const verifiedUserId =
      allowApproveFields && (verifiedName || verifiedSig) ? input.userId : null;

    await client.query('BEGIN');

    const insertSession = await client.query(
      `
      INSERT INTO "his_db".stock_count_sessions (
        audit_date, auditor_name, location, copy_no, status,
        total_skus, counted_skus, mismatched_skus,
        checked_by_name, checked_by_signature, checked_by_date, checked_by_user_id,
        verified_by_name, verified_by_signature, verified_by_date, verified_by_user_id,
        ai_analysis, created_by, updated_by
      ) VALUES (
        $1::date, $2, $3, $4, $5,
        $6, $7, $8,
        $9, $10, $11::date, $12,
        $13, $14, $15::date, $16,
        $17::jsonb, $18, $18
      )
      RETURNING id
      `,
      [
        input.auditDate,
        input.auditorName,
        input.location,
        input.copyNo,
        effectiveStatus,
        resolvedItems.length,
        countedSkus,
        mismatchedSkus,
        input.checkedByName,
        input.checkedBySignature,
        input.checkedByDate,
        input.checkedByName || input.checkedBySignature ? input.userId : null,
        verifiedName,
        verifiedSig,
        verifiedDate,
        verifiedUserId,
        input.aiAnalysis ? JSON.stringify(input.aiAnalysis) : null,
        input.userId,
      ]
    );

    const sessionId: number = insertSession.rows[0].id;

    for (const item of resolvedItems) {
      await client.query(
        `
        INSERT INTO "his_db".stock_count_items (
          session_id, single_sku_id, sku, sku_name, sku_note,
          system_quantity, manual_quantity, manual_input_unit, manual_raw_count, difference,
          remark_damage, remark_missing, remark_recounted,
          sort_order, has_history_on_date
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
        `,
        [
          sessionId,
          item.singleSkuId,
          item.sku,
          item.skuName,
          item.skuNote,
          item.systemQuantity,
          item.manualQuantity,
          item.manualInputUnit || 'sku',
          item.manualRawCount ?? null,
          item.difference,
          item.remarkDamage,
          item.remarkMissing,
          item.remarkRecounted,
          item.sortOrder,
          item.hasHistoryOnDate,
        ]
      );
    }

    await client.query('COMMIT');
    const created = await getStockCountSessionById(sessionId);
    if (!created) throw new Error('Failed to reload created stock count session');
    return created;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function updateStockCountSession(
  id: number,
  input: SaveSessionInput
): Promise<StockCountSession | null | 'FORBIDDEN_APPROVED'> {
  if (!pool) throw new Error('Database not configured');
  const client = await pool.connect();

  try {
    await client.query("SET timezone = 'Asia/Kuala_Lumpur'");
    await client.query('BEGIN');

    // Lock the row inside the transaction to prevent TOCTOU races with concurrent approvals
    const lockRes = await client.query(
      `SELECT * FROM "his_db".stock_count_sessions WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (lockRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const existingRow = lockRes.rows[0];
    const existing = mapSessionRow(existingRow);

    if (existing.status === 'approved' && !input.canApprove) {
      await client.query('ROLLBACK');
      return 'FORBIDDEN_APPROVED';
    }

    const existingItemsRes = await client.query(
      `SELECT * FROM "his_db".stock_count_items WHERE session_id = $1 ORDER BY sort_order ASC, id ASC`,
      [id]
    );
    existing.items = existingItemsRes.rows.map(mapItemRow);

    const sameDate = existing.auditDate === input.auditDate;
    const lockedMap = sameDate
      ? new Map((existing.items || []).map((item) => [item.sku, item]))
      : undefined;

    const resolvedItems = await resolveAuthoritativeItems(
      input.auditDate,
      input.items,
      lockedMap
    );

    const countedSkus = resolvedItems.filter((i) => i.manualQuantity !== null).length;
    const mismatchedSkus = resolvedItems.filter(
      (i) => i.manualQuantity !== null && i.difference !== 0
    ).length;

    // Preserve Checked By user_id unless checker name/signature actually changed
    const checkedUnchanged =
      input.checkedByName === existing.checkedByName &&
      input.checkedBySignature === existing.checkedBySignature;
    const checkedUserId = checkedUnchanged
      ? existing.checkedByUserId
      : input.checkedByName || input.checkedBySignature
      ? input.userId
      : null;

    // Preserve verified_by fields server-side if caller is not Admin/Dev
    const verifiedName = input.canApprove
      ? input.verifiedByName !== undefined
        ? input.verifiedByName
        : existing.verifiedByName
      : existing.verifiedByName;
    const verifiedSig = input.canApprove
      ? input.verifiedBySignature !== undefined
        ? input.verifiedBySignature
        : existing.verifiedBySignature
      : existing.verifiedBySignature;
    const verifiedDate = input.canApprove
      ? input.verifiedByDate !== undefined
        ? input.verifiedByDate
        : existing.verifiedByDate
      : existing.verifiedByDate;
    const verifiedUnchanged =
      verifiedName === existing.verifiedByName &&
      verifiedSig === existing.verifiedBySignature;
    const verifiedUserId = input.canApprove
      ? verifiedUnchanged
        ? existing.verifiedByUserId
        : verifiedName || verifiedSig
        ? input.userId
        : null
      : existing.verifiedByUserId;

    let effectiveStatus: StockCountStatus = existing.status;
    if (input.canApprove) {
      effectiveStatus = input.status;
    } else if (existing.status === 'approved') {
      effectiveStatus = 'approved';
    } else {
      effectiveStatus = input.status === 'approved' ? 'submitted' : input.status;
    }

    await client.query(
      `
      UPDATE "his_db".stock_count_sessions
      SET
        audit_date = $1::date,
        auditor_name = $2,
        location = $3,
        copy_no = $4,
        status = $5,
        total_skus = $6,
        counted_skus = $7,
        mismatched_skus = $8,
        checked_by_name = $9,
        checked_by_signature = $10,
        checked_by_date = $11::date,
        checked_by_user_id = $12,
        verified_by_name = $13,
        verified_by_signature = $14,
        verified_by_date = $15::date,
        verified_by_user_id = $16,
        ai_analysis = COALESCE($17::jsonb, ai_analysis),
        updated_by = $18,
        updated_at = NOW()
      WHERE id = $19
      `,
      [
        input.auditDate,
        input.auditorName,
        input.location,
        input.copyNo,
        effectiveStatus,
        resolvedItems.length,
        countedSkus,
        mismatchedSkus,
        input.checkedByName,
        input.checkedBySignature,
        input.checkedByDate,
        checkedUserId,
        verifiedName,
        verifiedSig,
        verifiedDate,
        verifiedUserId,
        input.aiAnalysis ? JSON.stringify(input.aiAnalysis) : null,
        input.userId,
        id,
      ]
    );

    await client.query(`DELETE FROM "his_db".stock_count_items WHERE session_id = $1`, [id]);

    for (const item of resolvedItems) {
      await client.query(
        `
        INSERT INTO "his_db".stock_count_items (
          session_id, single_sku_id, sku, sku_name, sku_note,
          system_quantity, manual_quantity, manual_input_unit, manual_raw_count, difference,
          remark_damage, remark_missing, remark_recounted,
          sort_order, has_history_on_date
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
        `,
        [
          id,
          item.singleSkuId,
          item.sku,
          item.skuName,
          item.skuNote,
          item.systemQuantity,
          item.manualQuantity,
          item.manualInputUnit || 'sku',
          item.manualRawCount ?? null,
          item.difference,
          item.remarkDamage,
          item.remarkMissing,
          item.remarkRecounted,
          item.sortOrder,
          item.hasHistoryOnDate,
        ]
      );
    }

    await client.query('COMMIT');
    return getStockCountSessionById(id);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function saveSessionAiAnalysis(
  sessionId: number,
  analysis: AnomalyReport
): Promise<void> {
  await query(
    `
    UPDATE "his_db".stock_count_sessions
    SET ai_analysis = $1::jsonb, updated_at = NOW()
    WHERE id = $2
    `,
    [JSON.stringify(analysis), sessionId]
  );
}

export async function deleteStockCountSession(id: number): Promise<boolean> {
  const res = await query(
    `DELETE FROM "his_db".stock_count_sessions WHERE id = $1 RETURNING id`,
    [id]
  );
  return res.rows.length > 0;
}

export async function getStockCountDefaultsForUser(userId: number): Promise<StockCountDefaults> {
  const res = await query(
    `
    SELECT role_slot, default_name, default_signature, default_location, updated_at
    FROM "his_db".stock_count_defaults
    WHERE user_id = $1
    `,
    [userId]
  );

  const defaults: StockCountDefaults = {
    checkedBy: { name: '', signature: null, updatedAt: null },
    verifiedBy: { name: '', signature: null, updatedAt: null },
    general: { location: '', auditorName: '', updatedAt: null },
  };

  for (const row of res.rows) {
    const updatedAt = row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at);
    if (row.role_slot === 'checked_by') {
      defaults.checkedBy = {
        name: row.default_name || '',
        signature: row.default_signature || null,
        updatedAt,
      };
    } else if (row.role_slot === 'verified_by') {
      defaults.verifiedBy = {
        name: row.default_name || '',
        signature: row.default_signature || null,
        updatedAt,
      };
    } else if (row.role_slot === 'general') {
      defaults.general = {
        location: row.default_location || '',
        auditorName: row.default_name || '',
        updatedAt,
      };
    }
  }

  return defaults;
}

export async function upsertStockCountDefault(params: {
  userId: number;
  roleSlot: StockCountDefaultSlot;
  defaultName: string;
  defaultSignature: string | null;
  defaultLocation?: string;
}): Promise<void> {
  await query(
    `
    INSERT INTO "his_db".stock_count_defaults (
      user_id, role_slot, default_name, default_signature, default_location, updated_at
    ) VALUES ($1, $2, $3, $4, $5, NOW())
    ON CONFLICT (user_id, role_slot)
    DO UPDATE SET
      default_name = EXCLUDED.default_name,
      default_signature = EXCLUDED.default_signature,
      default_location = EXCLUDED.default_location,
      updated_at = NOW()
    `,
    [
      params.userId,
      params.roleSlot,
      params.defaultName,
      params.defaultSignature,
      params.defaultLocation || '',
    ]
  );
}
