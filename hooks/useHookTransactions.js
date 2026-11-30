import { useState, useEffect, useContext } from 'react';
import { UserContext } from '@/contexts/UserContext';
import { DBContext } from '@/contexts/DBContext';
import { getTransactionInfoByUser } from '@/db/user-specific/Transactions';

const useHookTransactions = () => {

    const [result, setResult] = useState(null);

    const { user, signedIn, authLoading } = useContext(UserContext);

    const { db } = useContext(DBContext);
    const userId = signedIn && !authLoading ? user?.id : null;
    const cloudUserId = signedIn && !authLoading ? user?.cloudUserId : null;

    useEffect(() => {
        let active = true;
        setResult(null);
        if (userId == null || !db) return () => { active = false; };

        const fetchTransactions = async () => {
            try {
                const transactions = await getTransactionInfoByUser(db, userId);
                if (active) setResult({ db, userId, cloudUserId, transactions });
            } catch (error) {
                if (active) {
                    console.error('Unable to load transactions:', error);
                    setResult({ db, userId, cloudUserId, error });
                }
            }
        };
        fetchTransactions();
        return () => { active = false; };
    }, [db, userId, cloudUserId]);

    const current = userId != null && result?.db === db &&
        result.userId === userId && result.cloudUserId === cloudUserId ? result : null;

    return {
        transactions: current?.transactions ?? [],
        loading: userId != null && !current,
        error: current?.error ?? null,
    };
};

export default useHookTransactions;