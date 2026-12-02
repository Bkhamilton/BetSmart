import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { DBContext } from '@/contexts/DBContext';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';
import { UserContext } from '@/contexts/UserContext';
import { DATA_PERIODS, getDataAnalytics } from '@/db/data/analytics';

export default function useDataAnalytics(selectedTime, enabled) {
    const { db } = useContext(DBContext);
    const { user, trigger } = useContext(UserContext);
    const { revision } = useContext(HistorySyncContext);
    const requestId = useRef(0);
    const [state, setState] = useState({ status: 'loading', data: null, owner: null, period: null });

    const refresh = useCallback(async () => {
        const request = ++requestId.current;
        if (!enabled || !db || !user) return;
        const owner = user.id;
        setState({ status: 'loading', data: null, owner, period: selectedTime });
        try {
            const data = await getDataAnalytics(db, owner, DATA_PERIODS[selectedTime]);
            if (request === requestId.current) setState({ status: 'ready', data, owner, period: selectedTime });
        } catch (error) {
            console.error('Unable to load Data analytics:', error);
            if (request === requestId.current) setState({ status: 'error', data: null, owner, period: selectedTime });
        }
    }, [db, user?.id, enabled, selectedTime]);

    useEffect(() => {
        refresh();
        return () => { requestId.current += 1; };
    }, [refresh, revision, trigger]);

    if (!user || !db) return { status: 'unavailable', data: null, refresh };
    if (state.owner !== user.id || state.period !== selectedTime) {
        return { status: 'loading', data: null, refresh };
    }
    return { ...state, refresh };
}
