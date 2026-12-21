import { NextRequest, NextResponse } from 'next/server';
import { requireTabAccess, unauthorizedResponse, forbiddenResponse } from '@/lib/auth/middleware';
import { query } from '@/lib/db/connection';
import { updateSingleSku, deleteSingleSku } from '@/lib/db/queries';
import { logActivity } from '@/lib/db/queries';
import { deleteProduct } from '@/lib/services/woocommerce';

export async function PUT(
    req: NextRequest,
    { params }: { params: { id: string } }
) {
    try {
        const { session, allowed } = await requireTabAccess(['admin:skus'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const id = parseInt(params.id);
        if (isNaN(id)) {
            return NextResponse.json({ error: 'Invalid SKU ID' }, { status: 400 });
        }

        const body = await req.json();
        const { name, description, woocommerceProductId, hidden, lowStockThreshold, emailAlertsEnabled } = body;

        // Get SKU before update for logging
        const skuResult = await query('SELECT * FROM "his_db".single_skus WHERE id = $1', [id]);
        if (!skuResult.rows[0]) {
            return NextResponse.json({ error: 'SKU not found' }, { status: 404 });
        }
        const skuBefore = skuResult.rows[0];

        // Safely parse low stock threshold
        let parsedLowStockThreshold: number | null | undefined = undefined;
        if (lowStockThreshold !== undefined) {
            if (lowStockThreshold === null || lowStockThreshold === '' || isNaN(Number(lowStockThreshold))) {
                parsedLowStockThreshold = null;
            } else {
                parsedLowStockThreshold = Math.max(0, Math.floor(Number(lowStockThreshold)));
            }
        }

        // Safely parse WooCommerce product ID
        let parsedWcProductId: number | null | undefined = undefined;
        if (woocommerceProductId !== undefined) {
            if (woocommerceProductId === null || woocommerceProductId === '' || isNaN(Number(woocommerceProductId))) {
                parsedWcProductId = null;
            } else {
                parsedWcProductId = Math.floor(Number(woocommerceProductId));
            }
        }

        // Update SKU
        const updatedSku = await updateSingleSku(id, {
            name,
            description,
            woocommerceProductId: parsedWcProductId,
            hidden,
            lowStockThreshold: parsedLowStockThreshold,
            emailAlertsEnabled
        });

        // Log activity (non-blocking)
        try {
            await logActivity({
                userId: session.user.id,
                action: 'sku_updated',
                entityType: 'single_sku',
                entityId: id,
                details: {
                    sku: updatedSku.sku,
                    before: { name: skuBefore.name, hidden: skuBefore.hidden || false },
                    after: { name: updatedSku.name, hidden: updatedSku.hidden || false }
                },
                success: true
            });
        } catch (logErr) {
            console.warn('⚠️ Failed to log SKU update activity:', logErr);
        }

        return NextResponse.json({ success: true, sku: updatedSku });
    } catch (error: any) {
        console.error('Error updating single SKU:', error);
        return NextResponse.json({ error: error.message || 'Internal server error', details: error.message }, { status: 500 });
    }
}

export async function DELETE(
    req: NextRequest,
    { params }: { params: { id: string } }
) {
    try {
        const { session, allowed } = await requireTabAccess(['admin:skus'], req);
        if (!session) return unauthorizedResponse();
        if (!allowed) return forbiddenResponse();

        const id = parseInt(params.id);
        if (isNaN(id)) {
            return NextResponse.json({ error: 'Invalid SKU ID' }, { status: 400 });
        }

        // Get SKU before deletion for logging and to get WooCommerce Product ID
        const skuResult = await query('SELECT * FROM "his_db".single_skus WHERE id = $1', [id]);
        if (!skuResult.rows[0]) {
            return NextResponse.json({ error: 'SKU not found' }, { status: 404 });
        }
        const skuToDelete = skuResult.rows[0];
        const wcProductId = skuToDelete.woocommerce_product_id;

        // Step 1: Delete from WooCommerce first (if product ID exists)
        let wcDeleteSuccess = false;
        let wcDeleteError: string | null = null;
        if (wcProductId) {
            try {
                const result = await deleteProduct(wcProductId);
                if (result) {
                    wcDeleteSuccess = true;
                    console.log(`✅ Deleted WooCommerce product ${wcProductId} for SKU ${skuToDelete.sku}`);
                } else {
                    wcDeleteError = 'WooCommerce returned unexpected response';
                    console.warn(`⚠️ WooCommerce deletion returned false for product ${wcProductId}`);
                }
            } catch (wcError: any) {
                // Check if product doesn't exist (404) - this is okay, product might already be deleted
                if (wcError.response?.status === 404 || wcError.message?.includes('404')) {
                    wcDeleteSuccess = true; // Treat as success since product doesn't exist
                    console.log(`ℹ️ WooCommerce product ${wcProductId} not found (may already be deleted)`);
                } else {
                    wcDeleteError = wcError.message || 'Unknown error';
                    console.error(`❌ Failed to delete WooCommerce product ${wcProductId}:`, wcError);
                }
            }
        } else {
            // No WooCommerce product ID, skip WC deletion
            wcDeleteSuccess = true;
        }

        // Step 2: Delete SKU from HIS (always proceed, even if WC deletion had issues)
        let deletedSku;
        try {
            deletedSku = await deleteSingleSku(id);
        } catch (hisError: any) {
            console.error(`❌ Failed to delete SKU from HIS:`, hisError);
            return NextResponse.json({ 
                error: `Failed to delete SKU from HIS: ${hisError.message || 'Unknown error'}` 
            }, { status: 500 });
        }

        // Log activity
        await logActivity({
            userId: session.user.id,
            action: 'sku_deleted',
            entityType: 'single_sku',
            entityId: id,
            details: { 
                sku: deletedSku.sku, 
                name: deletedSku.name,
                woocommerceProductId: wcProductId,
                wcProductDeleted: wcDeleteSuccess,
                wcDeleteError: wcDeleteError
            },
            success: true
        });

        // Return success message based on WC deletion status
        if (wcDeleteSuccess) {
            return NextResponse.json({ 
                success: true, 
                message: 'SKU deleted successfully from both HIS and WooCommerce' 
            });
        } else {
            return NextResponse.json({ 
                success: true, 
                message: `SKU deleted from HIS, but WooCommerce deletion failed: ${wcDeleteError}`,
                warning: `WooCommerce product ${wcProductId} may still exist`
            });
        }
    } catch (error: any) {
        console.error('Error deleting single SKU:', error);
        return NextResponse.json({ error: 'Internal server error', details: error.message }, { status: 500 });
    }
}
