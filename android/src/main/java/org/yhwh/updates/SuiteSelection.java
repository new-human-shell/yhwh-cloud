package org.yhwh.updates;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

/** Owned by one review screen. A first install is a choice about one specific release. */
final class SuiteSelection {
    private final Map<String, String> newApps = new HashMap<>();

    void include(SuiteCatalog.Release release, boolean selected) {
        if (selected) newApps.put(release.app.pkg, release.hash);
        else newApps.remove(release.app.pkg);
    }

    boolean has(SuiteCatalog.Release release) {
        return release.hash.equals(newApps.get(release.app.pkg));
    }

    void selectNew(SuiteCatalog.Report report, boolean selected) {
        newApps.clear();
        if (selected) {
            for (SuiteCatalog.Release release : report.available)
                if (report.isNew(release)) include(release, true);
        }
    }

    List<SuiteCatalog.Release> batch(SuiteCatalog.Report report, String onlyPackage,
                                     Predicate<SuiteCatalog.Release> includeUpdate) {
        List<SuiteCatalog.Release> selected = new ArrayList<>();
        for (SuiteCatalog.Release r : report.available) {
            if (onlyPackage != null) {
                if (onlyPackage.equals(r.app.pkg)) selected.add(r);
            } else if (report.isNew(r) ? has(r) : includeUpdate.test(r)) {
                selected.add(r);
            }
        }
        return selected;
    }
}
