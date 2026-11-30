import { useState, useContext, useEffect, useRef } from 'react';
import { Alert, Platform } from 'react-native';
import { DBContext } from '@/contexts/DBContext';
import { UserContext } from '@/contexts/UserContext';
import { insertBalance, getBalanceByUser } from '@/db/user-specific/Balance';
import { getTransactionsByUser } from '@/db/user-specific/Transactions';
import { getMonthlyWithdrawals, getMonthlyDeposits, getMonthlyBookieActivity } from '@/db/user-specific/Transactions';
import { recordCashMovement, recordOpeningBalance } from '@/db/user-specific/BalanceLedger';
import { removeUserBookieBalance, reactivateUserBookieBalance } from '@/db/user-specific/UserBookieLifecycle';

const showBookieError = (message) => {
    if (Platform.OS === 'web' && typeof globalThis.alert === 'function') globalThis.alert(message);
    else Alert.alert('Sportsbook not changed', message);
};

const useUserBalDataState = () => {
    
    const { db } = useContext(DBContext);

    const { user, setUserBalance, signedIn } = useContext(UserContext);
    const activeUserId = useRef(null);
    activeUserId.current = signedIn ? user?.id ?? null : null;

    const [addBookieModalVisible, setAddBookieModalVisible] = useState(false);
    const [transactionModalVisible, setTransactionModalVisible] = useState(false);

    const [transactionTitle, setTransactionTitle] = useState('');
    const [transactionBookie, setTransactionBookie] = useState({});

    const [userTransactions, setUserTransactions] = useState([]);

    const [monthlyDeposits, setMonthlyDeposits] = useState(0);
    const [monthlyWithdrawals, setMonthlyWithdrawals] = useState(0);
    const [topBookie, setTopBookie] = useState(null);

    const openAddBookieModal = () => {
        setAddBookieModalVisible(true);
    }

    const closeAddBookieModal = () => {
        setAddBookieModalVisible(false);
    }

    function updateTransactionInfo(title, bookie) {
        setTransactionTitle(title);
        setTransactionBookie(bookie);
    }
    
    function openTransactionModal(type, bookie) {
        updateTransactionInfo(type, bookie);
        setTransactionModalVisible(true);
    }
      
    function closeTransactionModal() {
        setTransactionModalVisible(false);
    }

    const addBookie = async (bookie) => {
        if (!user || !db || activeUserId.current !== user.id) {
            showBookieError('Sign in before adding a sportsbook.');
            return;
        }
        try {
            let balances;
            await db.withTransactionAsync(async () => {
                const association = await db.getFirstAsync(
                    'SELECT deletedAt FROM UserBookies WHERE userId = ? AND bookieId = ?',
                    [user.id, bookie.id]
                );
                if (association?.deletedAt) {
                    await reactivateUserBookieBalance(db, user.id, bookie.id);
                } else {
                    await insertBalance(db, bookie.id, 0, user.id);
                    await recordOpeningBalance(db, {
                        userId: user.id,
                        bookieId: bookie.id,
                        balance: '0',
                        sourceType: 'local_opening_balance',
                        sourceId: String(bookie.id),
                    });
                }
                balances = await getBalanceByUser(db, user.id);
                if (activeUserId.current !== user.id) throw new Error('ACCOUNT_CHANGED');
            });
            if (activeUserId.current === user.id) setUserBalance(balances);
        } catch (error) {
            if (activeUserId.current === user.id) {
                showBookieError(error?.message === 'REACTIVATION_WAIT_FOR_SYNC'
                    ? 'Sync the sportsbook removal before re-adding it. Your betting history remains saved.'
                    : 'The sportsbook could not be added. Your records were not changed; sync or reconcile the account and try again.');
            }
        }
    };

    const deleteBalBookie = async (bookieId, userId) => {
        if (!db || activeUserId.current !== userId) {
            showBookieError('Sign in to the matching account before removing a sportsbook.');
            return;
        }
        try {
            let balances;
            await db.withTransactionAsync(async () => {
                await removeUserBookieBalance(db, userId, bookieId);
                balances = await getBalanceByUser(db, userId);
                if (activeUserId.current !== userId) throw new Error('ACCOUNT_CHANGED');
            });
            if (activeUserId.current === userId) setUserBalance(balances);
        } catch {
            if (activeUserId.current === userId) {
                showBookieError('The sportsbook could not be removed. Your records were not changed.');
            }
        }
    };

    const confirmTransaction = async (bookieId, title, initialAmount, transactionAmount, updatedBalance) => {
        if (!user || !db) throw new Error('A signed-in user and database are required for a cash transaction.');
        const timestamp = new Date().toISOString();
        const description = `${title} for ${transactionAmount} with ${transactionBookie?.name ?? ''}`;
        try {
            let balances;
            let transactions;
            await db.withTransactionAsync(async () => {
                await recordCashMovement(db, {
                    bookieId,
                    userId: user.id,
                    transactionType: title,
                    amount: transactionAmount,
                    timestamp,
                    description,
                });
                balances = await getBalanceByUser(db, user.id);
                transactions = await getTransactionsByUser(db, user.id);
            });
            setUserBalance(balances);
            setUserTransactions(transactions);
        } catch (error) {
            console.error('Unable to record cash transaction:', error);
            throw error;
        }
    }

    const onConfirmTransaction = (bookieId, title, initialAmount, transactionAmount, updatedBalance) => {
        confirmTransaction(bookieId, title, initialAmount, transactionAmount, updatedBalance)
            .then(closeTransactionModal)
            .catch((error) => console.error('Cash transaction was not saved:', error));
    }

    useEffect(() => {
        const fetchUserTransactions = async () => {
            if (user && signedIn) {
                const transactions = await getTransactionsByUser(db, user.id);
                setUserTransactions(transactions);
            } else {
                setUserTransactions([]);
            }
        };

        const fetchMonthlyBalanceChanges = async () => {
            if (user && signedIn) {
                const deposits = await getMonthlyDeposits(db, user.id);
                const withdrawals = await getMonthlyWithdrawals(db, user.id);
                setMonthlyDeposits(deposits);
                setMonthlyWithdrawals(withdrawals);
            } else {
                setMonthlyDeposits(0);
                setMonthlyWithdrawals(0);
            }
        };

        const fetchTopBookie = async () => {
            if (user && signedIn) {
                const bookieActivity = await getMonthlyBookieActivity(db, user.id);
                setTopBookie(bookieActivity);
            } else {
                setTopBookie(null);
            }
        };

        fetchUserTransactions();
        fetchMonthlyBalanceChanges();
        fetchTopBookie();
    }, [db, user, signedIn]);

    return {
        addBookieModalVisible,
        transactionModalVisible,
        transactionTitle,
        transactionBookie,
        userTransactions,
        monthlyDeposits,
        monthlyWithdrawals,
        topBookie,
        setUserTransactions,
        openAddBookieModal,
        closeAddBookieModal,
        openTransactionModal,
        closeTransactionModal,
        addBookie,
        deleteBalBookie,
        confirmTransaction,
        onConfirmTransaction,
    };
};

export default useUserBalDataState;