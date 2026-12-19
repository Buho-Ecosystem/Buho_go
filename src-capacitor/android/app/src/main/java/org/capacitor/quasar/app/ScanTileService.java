package org.capacitor.quasar.app;

/** Opens the same scanner as the Scan QR launcher shortcut. */
public final class ScanTileService extends ActionTileService {

    @Override
    protected String kind() {
        return OpenActionIntents.KIND_SCAN;
    }

    @Override
    protected int defaultLabel() {
        return R.string.quick_access_tile_scan;
    }
}
