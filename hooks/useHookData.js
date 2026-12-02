import { useState, useEffect, useContext, useRef } from 'react';
import { UserContext } from '@/contexts/UserContext';
import { DBContext } from '@/contexts/DBContext';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';
import { getProfitByPeriod, getWonBetSlipCountByPeriod, getWinRateByPeriod, getROIByPeriod, getTotalBetAmountByPeriod } from '@/db/data/data';
import { DATA_PERIODS } from '@/db/data/analytics';

const useHookData = () => {

    const [selectedTime, setSelectedTime] = useState('7D');
    const [data, setData] = useState({
        totalProfit: 0,
        wonBetCount: 0,
        winRate: 0,
        roi: 0,
    });
    const [dataOwner, setDataOwner] = useState(null);

    const { user } = useContext(UserContext);
    const { db } = useContext(DBContext);
    const { revision } = useContext(HistorySyncContext);
    const requestId = useRef(0);
  
    const selectTime = (timeRange) => {
        setSelectedTime(timeRange);
    };
    
    const fetchData = async () => {
        const request = ++requestId.current;
        if (!user || !db) {
            setData({ totalProfit: 0, wonBetCount: 0, winRate: 0, roi: 0 });
            setDataOwner(null);
            return;
        }
        try {
            const period = DATA_PERIODS[selectedTime];
            const profit = await getProfitByPeriod(db, user.id, period);
            const wonCount = await getWonBetSlipCountByPeriod(db, user.id, period);
            const rate = await getWinRateByPeriod(db, user.id, period);
            const roi = await getROIByPeriod(db, user.id, period);
            const totalBetAmount = await getTotalBetAmountByPeriod(db, user.id, period);
            if (request === requestId.current) {
                setData({
                    totalProfit: profit,
                    wonBetCount: wonCount,
                    winRate: rate,
                    roi: roi,
                    totalBetAmount: totalBetAmount,
                });
                setDataOwner(user.id);
            }
        } catch (error) {
            console.error('Error fetching data:', error);
        }
    };

    useEffect(() => {
        fetchData();
        return () => { requestId.current += 1; };
    }, [selectedTime, db, user?.id, revision]);

    const refreshData = () => {
        fetchData();
    };

    return {
        selectTime,
        selectedTime,
        data: user && dataOwner === user.id
            ? data
            : { totalProfit: 0, wonBetCount: 0, winRate: 0, roi: 0 },
        refreshData,
    };
};

export default useHookData;