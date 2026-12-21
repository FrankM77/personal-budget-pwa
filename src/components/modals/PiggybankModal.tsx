import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, PiggyBank } from 'lucide-react';
import { useToastStore } from '../../stores/toastStore';
import type { Envelope } from '../../models/types';
import logger from '../../utils/logger';

export interface ConvertPiggybankPayload {
  name: string;
  monthlyContribution: number;
  targetAmount?: number;
  color: string;
  icon: string;
  paused: boolean;
  includeHistory: boolean;
}

interface PiggybankModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (piggybankData: Partial<Envelope>) => Promise<void>;
  onConvert?: (config: ConvertPiggybankPayload) => Promise<void>;
  existingPiggybank?: Envelope;
  mode?: 'create' | 'edit' | 'convert';
  initialMonthlyContribution?: number;
  currentMonthBalance?: number;
  currentMonth?: string;
}

export const PiggybankModal: React.FC<PiggybankModalProps> = ({
  isOpen,
  onClose,
  onSave,
  onConvert,
  existingPiggybank,
  mode,
  initialMonthlyContribution,
  currentMonthBalance,
  currentMonth,
}) => {
  const effectiveMode: 'create' | 'edit' | 'convert' =
    mode ?? (existingPiggybank ? 'edit' : 'create');
  const isConvertMode = effectiveMode === 'convert';

  const showToast = useToastStore((s) => s.showToast);
  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [monthlyContribution, setMonthlyContribution] = useState('');
  const [color, setColor] = useState('#3B82F6');
  const [icon, setIcon] = useState('piggy-bank');
  const [paused, setPaused] = useState(false);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [startMonth, setStartMonth] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isConvertMode && existingPiggybank) {
      setName(existingPiggybank.name);
      setTargetAmount('');
      const initialContrib = initialMonthlyContribution ?? 0;
      setMonthlyContribution(initialContrib > 0 ? initialContrib.toFixed(2) : '0.00');
      setColor('#3B82F6');
      setIcon('piggy-bank');
      setPaused(false);
      setIncludeHistory(false);
      setStartMonth('');
    } else if (existingPiggybank) {
      setName(existingPiggybank.name);
      setTargetAmount(existingPiggybank.piggybankConfig?.targetAmount?.toString() || '');
      setMonthlyContribution(existingPiggybank.piggybankConfig?.monthlyContribution.toString() || '0');
      setColor(existingPiggybank.piggybankConfig?.color || '#3B82F6');
      setIcon(existingPiggybank.piggybankConfig?.icon || 'piggy-bank');
      setPaused(existingPiggybank.piggybankConfig?.paused || false);
      setIncludeHistory(false);
      setStartMonth(existingPiggybank.piggybankConfig?.startMonth || '');
    } else {
      setName('');
      setTargetAmount('');
      setMonthlyContribution('');
      setColor('#3B82F6');
      setIcon('piggy-bank');
      setPaused(false);
      setIncludeHistory(false);
      setStartMonth('');
    }
  }, [existingPiggybank, isOpen, isConvertMode, initialMonthlyContribution]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || (!isConvertMode && !monthlyContribution)) return;

    const parsedContribution = parseFloat(monthlyContribution || '0');
    if (isNaN(parsedContribution) || parsedContribution < 0) return;

    setIsSaving(true);
    try {
      if (isConvertMode && onConvert) {
        const parsedTarget = targetAmount ? parseFloat(targetAmount) : undefined;
        await onConvert({
          name: name.trim(),
          monthlyContribution: parsedContribution,
          targetAmount: parsedTarget && parsedTarget > 0 ? parsedTarget : undefined,
          color,
          icon,
          paused,
          includeHistory,
        });
        onClose();
        return;
      }

      const piggybankData: Partial<Envelope> = {
        name: name.trim(),
        isPiggybank: true,
        piggybankConfig: {
          monthlyContribution: parsedContribution,
          color,
          icon,
          paused,
          startMonth: startMonth.trim(),
        }
      };

      // Only include targetAmount if it has a value
      if (targetAmount && parseFloat(targetAmount) > 0) {
        piggybankData.piggybankConfig!.targetAmount = parseFloat(targetAmount);
      }

      if (existingPiggybank) {
        piggybankData.id = existingPiggybank.id;
        piggybankData.currentBalance = existingPiggybank.currentBalance;
        piggybankData.lastUpdated = new Date().toISOString();
        piggybankData.isActive = existingPiggybank.isActive;
        piggybankData.orderIndex = existingPiggybank.orderIndex;
        piggybankData.userId = existingPiggybank.userId;
      }

      await onSave(piggybankData);
      onClose();
    } catch (error) {
      logger.error('Error saving piggybank:', error);
      showToast(
        isConvertMode ? 'Failed to convert envelope to piggybank' : 'Failed to save piggybank',
        'error'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const colorOptions = [
    { value: '#3B82F6', label: 'Blue' },
    { value: '#10B981', label: 'Green' },
    { value: '#F59E0B', label: 'Amber' },
    { value: '#EF4444', label: 'Red' },
    { value: '#8B5CF6', label: 'Purple' },
    { value: '#EC4899', label: 'Pink' }
  ];

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl max-w-md w-full max-h-[90vh] overflow-y-auto relative z-10"
          >
            {/* Header */}
            <div className="sticky top-0 bg-white dark:bg-zinc-900 border-b border-gray-200 dark:border-zinc-800 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/30 rounded-full flex items-center justify-center">
                  <PiggyBank size={20} className="text-blue-600 dark:text-blue-400" />
                </div>
                <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                  {isConvertMode ? 'Convert to Piggybank' : existingPiggybank ? 'Edit Piggybank' : 'New Piggybank'}
                </h2>
              </div>
              <button
                onClick={onClose}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
              >
                <X size={24} />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="p-6 space-y-5">
              {/* Name */}
              <div className="space-y-2">
                <label htmlFor="piggybank-name" className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                  Piggybank Name *
                </label>
                <input
                  type="text"
                  id="piggybank-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Vacation Fund, Emergency Savings"
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-zinc-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                  required
                  autoFocus
                />
              </div>

              {/* Monthly Contribution */}
              <div className="space-y-2">
                <label htmlFor="monthly-contribution" className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                  Monthly Auto-Contribution *
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 dark:text-zinc-500 font-semibold">$</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    id="monthly-contribution"
                    value={monthlyContribution}
                    onChange={(e) => {
                      const rawValue = e.target.value.replace(/\D/g, ''); // Strip non-digits
                      if (!rawValue) {
                        setMonthlyContribution('');
                        return;
                      }
                      const cents = parseInt(rawValue, 10);
                      const dollars = (cents / 100).toFixed(2);
                      setMonthlyContribution(dollars);
                    }}
                    placeholder="0.00"
                    className="w-full pl-8 pr-4 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-zinc-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                    required
                  />
                </div>
                <p className="text-xs text-gray-500 dark:text-zinc-500">
                  This amount will be automatically added each month and deducted from Available to Budget
                </p>
              </div>

              {/* Target Amount (Optional) */}
              <div className="space-y-2">
                <label htmlFor="target-amount" className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                  Target Goal (Optional)
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 dark:text-zinc-500 font-semibold">$</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    id="target-amount"
                    value={targetAmount}
                    onChange={(e) => {
                      const rawValue = e.target.value.replace(/\D/g, ''); // Strip non-digits
                      if (!rawValue) {
                        setTargetAmount('');
                        return;
                      }
                      const cents = parseInt(rawValue, 10);
                      const dollars = (cents / 100).toFixed(2);
                      setTargetAmount(dollars);
                    }}
                    placeholder="0.00"
                    className="w-full pl-8 pr-4 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-zinc-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                  />
                </div>
                <p className="text-xs text-gray-500 dark:text-zinc-500">
                  Set a savings goal to track progress
                </p>
              </div>

              {/* Pause Toggle */}
              <div className="space-y-2">
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={paused}
                    onChange={(e) => setPaused(e.target.checked)}
                    className="w-5 h-5 rounded border-gray-300 dark:border-zinc-700 text-blue-600 focus:ring-2 focus:ring-blue-500"
                  />
                  <div>
                    <span className="text-sm font-medium text-gray-700 dark:text-zinc-300">
                      Pause auto-contributions
                    </span>
                    <p className="text-xs text-gray-500 dark:text-zinc-500">
                      Monthly contributions will be skipped while paused
                    </p>
                  </div>
                </label>
              </div>

              {/* Starting Balance Option (Convert Mode Only) */}
              {isConvertMode && (
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                    Starting Balance
                  </label>
                  <div className="space-y-2">
                    <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      !includeHistory
                        ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                        : 'border-gray-200 dark:border-zinc-700 hover:bg-gray-50 dark:hover:bg-zinc-800/50'
                    }`}>
                      <input
                        type="radio"
                        name="balance-mode"
                        checked={!includeHistory}
                        onChange={() => setIncludeHistory(false)}
                        className="mt-1 text-blue-600 focus:ring-blue-500"
                      />
                      <div>
                        <div className="text-sm font-medium text-gray-900 dark:text-white">
                          Start from {currentMonth || 'this month'}{' '}
                          {currentMonthBalance !== undefined && (
                            <span className="text-blue-600 dark:text-blue-400">
                              ({new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(currentMonthBalance)})
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-gray-500 dark:text-zinc-400">
                          Recommended — rolls over from this month forward without counting older months
                        </p>
                      </div>
                    </label>
                    <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      includeHistory
                        ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                        : 'border-gray-200 dark:border-zinc-700 hover:bg-gray-50 dark:hover:bg-zinc-800/50'
                    }`}>
                      <input
                        type="radio"
                        name="balance-mode"
                        checked={includeHistory}
                        onChange={() => setIncludeHistory(true)}
                        className="mt-1 text-blue-600 focus:ring-blue-500"
                      />
                      <div>
                        <div className="text-sm font-medium text-gray-900 dark:text-white">
                          Include all past months&apos; history
                        </div>
                        <p className="text-xs text-gray-500 dark:text-zinc-400">
                          Sums every historical transaction for this envelope into the piggybank balance
                        </p>
                      </div>
                    </label>
                  </div>
                </div>
              )}

              {/* Balance Start Month (Edit Mode Only) */}
              {effectiveMode === 'edit' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="balance-start-month" className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                      Balance Start Month
                    </label>
                    <div className="flex items-center gap-2">
                      {currentMonth && startMonth !== currentMonth && (
                        <button
                          type="button"
                          onClick={() => setStartMonth(currentMonth)}
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Use {currentMonth}
                        </button>
                      )}
                      {startMonth && (
                        <button
                          type="button"
                          onClick={() => setStartMonth('')}
                          className="text-xs font-medium text-gray-500 dark:text-zinc-400 hover:underline"
                        >
                          All History
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="month"
                    id="balance-start-month"
                    value={startMonth}
                    onChange={(e) => setStartMonth(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all [color-scheme:dark]"
                  />
                  <p className="text-xs text-gray-500 dark:text-zinc-500">
                    {startMonth
                      ? `Only transactions from ${startMonth} onward count toward this piggybank's balance.`
                      : 'Blank = include all historical transactions.'}
                  </p>
                </div>
              )}

              {/* Color Selection */}
              <div className="space-y-2">
                <label className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                  Color
                </label>
                <div className="grid grid-cols-6 gap-2">
                  {colorOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setColor(option.value)}
                      className={`w-full aspect-square rounded-lg transition-all ${
                        color === option.value
                          ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-zinc-900'
                          : 'hover:scale-110'
                      }`}
                      style={{ backgroundColor: option.value }}
                      title={option.label}
                    />
                  ))}
                </div>
              </div>

              {/* Actions */}
              <div className="pt-4 flex gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-3 px-4 rounded-xl border border-gray-200 dark:border-zinc-700 text-gray-600 dark:text-zinc-400 font-semibold bg-white dark:bg-zinc-800 hover:bg-gray-50 dark:hover:bg-zinc-700 transition-colors"
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!name.trim() || (!isConvertMode && !monthlyContribution) || isSaving}
                  className={`flex-1 py-3 px-4 rounded-xl font-semibold shadow-sm text-white transition-colors ${
                    name.trim() && (isConvertMode || monthlyContribution) && !isSaving
                      ? 'bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600'
                      : 'bg-gray-300 dark:bg-zinc-600 cursor-not-allowed'
                  }`}
                >
                  {isSaving
                    ? isConvertMode ? 'Converting...' : 'Saving...'
                    : isConvertMode ? 'Convert' : existingPiggybank ? 'Update' : 'Create'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
