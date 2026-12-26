package com.frauddetection.common.events.source;

import java.util.regex.Pattern;

/** Canonical run identity shared by source occurrence persistence and scoring. */
public final class SourceOccurrenceRunId {
    public static final String INITIAL_RUN = "initial";
    private static final Pattern RESCORE = Pattern.compile("rescore:[A-Za-z0-9._:-]{1,119}");

    private SourceOccurrenceRunId() {
    }

    public static boolean isInitial(String value) {
        return INITIAL_RUN.equals(value);
    }

    public static boolean isRescore(String value) {
        return value != null && RESCORE.matcher(value).matches();
    }

    public static boolean isValid(String value) {
        return isInitial(value) || isRescore(value);
    }

    public static String require(String value) {
        if (!isValid(value)) {
            throw new IllegalArgumentException("SOURCE_OCCURRENCE_RUN_ID_INVALID");
        }
        return value;
    }
}
