import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Folder, PiggyBank } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../stores/budgetStore';
import { useToastStore } from '../stores/toastStore';
import logger from '../utils/logger';

export const AddEnvelopeView: React.FC = () => {
  const { addEnvelope, setEnvelopeAllocation, currentMonth, categories, fetchCategories } = useBudgetStore(
    useShallow((s) => ({
      addEnvelope: s.addEnvelope,
      setEnvelopeAllocation: s.setEnvelopeAllocation,
      currentMonth: s.currentMonth,
      categories: s.categories,
      fetchCategories: s.fetchCategories,
    }))
  );
  const showToast = useToastStore((s) => s.showToast);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Load categories if empty
  React.useEffect(() => {
    if (categories.length === 0) {
      fetchCategories();
    }
  }, [categories.length, fetchCategories]);

  const [name, setName] = useState('');
  const [isPiggybank, setIsPiggybank] = useState(searchParams.get('type') === 'piggybank');
  const [categoryId, setCategoryId] = useState(searchParams.get('categoryId') || '');

  // Set default category when categories load and no categoryId from URL
  React.useEffect(() => {
    if (!searchParams.get('categoryId') && categories.length > 0 && !categoryId) {
      const defaultCat = categories.find(c => c.isDefault);
      if (defaultCat) {
        logger.log('🔍 [DEBUG] AddEnvelopeView: Setting default category:', defaultCat.id, defaultCat.name);
        setCategoryId(defaultCat.id);
      }
    }
  }, [categories, searchParams, categoryId]);
  
  const [targetAmount, setTargetAmount] = useState('');
  const [monthlyContribution, setMonthlyContribution] = useState('');
  const [color, setColor] = useState('#3B82F6');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || isSubmitting) return;

    logger.log('🔍 [DEBUG] AddEnvelopeView.handleSave called:', {
      name,
      categoryId,
      isPiggybank,
      categoriesLength: categories.length
    });

    setIsSubmitting(true);

    // Get next orderIndex (after last envelope)
    const envelopes = useBudgetStore.getState().envelopes;
    // Find the highest orderIndex and add 1
    const maxOrderIndex = envelopes.length > 0 ? Math.max(...envelopes.map(e => e.orderIndex ?? 0)) : -1;
    const nextOrderIndex = maxOrderIndex + 1;

    // For piggybanks, use the current viewing month as the creation date
    // This ensures piggybanks only appear from their creation month forward
    const creationDate = isPiggybank 
      ? new Date(`${currentMonth}-01T00:00:00`)  // Local time, not UTC
      : new Date();

    // Create the envelope or piggybank
    const envelopeData: any = {
      name,
      currentBalance: 0,
      lastUpdated: new Date().toISOString(),
      createdAt: creationDate.toISOString(),
      isActive: true,
      orderIndex: nextOrderIndex,
      categoryId: categoryId || undefined
    };

    if (isPiggybank) {
      envelopeData.isPiggybank = true;
      const piggybankConfig: any = {
        monthlyContribution: parseFloat(monthlyContribution || '0'),
        color,
        icon: 'piggy-bank'
      };
      
      // Only include targetAmount if it has a value
      if (targetAmount && parseFloat(targetAmount) > 0) {
        piggybankConfig.targetAmount = parseFloat(targetAmount);
      }
      
      envelopeData.piggybankConfig = piggybankConfig;
    }

    // Start envelope creation (optimistic update happens immediately)
    const envelopePromise = addEnvelope(envelopeData);
    
    // Chain allocation creation after envelope
    envelopePromise.then((newEnvelopeId) => {
      if (newEnvelopeId) {
        // Start allocation creation (optimistic update happens immediately)
        const allocationAmount = isPiggybank ? parseFloat(monthlyContribution || '0') : 0;
        setEnvelopeAllocation(newEnvelopeId, allocationAmount).catch(err => 
          logger.error('Failed to create allocation:', err)
        );
        
        // Only navigate on successful creation
        setTimeout(() => {
          navigate('/');
        }, 50);
      }
    }).catch(err => {
      logger.error('Failed to create envelope:', err);
      showToast(err.message || 'Failed to create envelope', 'error');
      setIsSubmitting(false);
      // Don't navigate on error - let user try again
    });
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-black pb-[calc(8rem+env(safe-area-inset-bottom))]">
      {/* Header */}
      <header className="bg-white dark:bg-black border-b dark:border-zinc-800 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3 sticky top-0 z-10 flex items-center shadow-sm">
        <button onClick={() => navigate('/')} className="mr-3 text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white">
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold text-gray-900 dark:text-white">{isPiggybank ? 'New Piggybank' : 'New Envelope'}</h1>
      </header>

      <div className="p-4 max-w-4xl mx-auto">
        <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-sm border border-gray-100 dark:border-zinc-800 overflow-hidden">
          <div className="p-6 bg-blue-50 dark:bg-zinc-800 border-b border-blue-100 dark:border-zinc-700 flex justify-center py-8">
            <div className="w-20 h-20 bg-blue-100 dark:bg-zinc-700 text-blue-600 dark:text-blue-400 rounded-full flex items-center justify-center">
              {isPiggybank ? <PiggyBank size={40} /> : <Folder size={40} />}
            </div>
          </div>

          <form onSubmit={handleSave} className="p-6 space-y-6 pb-6">
            
            {/* Envelope Type Toggle */}
             <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                Type
              </label>
              <div className="flex bg-gray-100 dark:bg-zinc-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setIsPiggybank(false)}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-semibold transition-all ${
                    !isPiggybank
                      ? 'bg-white dark:bg-zinc-700 text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-gray-500 dark:text-zinc-400 hover:text-gray-700 dark:hover:text-zinc-300'
                  }`}
                >
                  Spending
                </button>
                <button
                  type="button"
                  onClick={() => setIsPiggybank(true)}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-semibold transition-all ${
                    isPiggybank
                      ? 'bg-white dark:bg-zinc-700 text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-gray-500 dark:text-zinc-400 hover:text-gray-700 dark:hover:text-zinc-300'
                  }`}
                >
                  Piggybank
                </button>
              </div>
            </div>

            {/* Category Selector */}
            <div className="space-y-2">
              <label htmlFor="category" className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                Category
              </label>
              <select
                id="category"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all appearance-none"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Name Input */}
            <div className="space-y-2">
              <label htmlFor="name" className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                {isPiggybank ? 'Piggybank Name' : 'Envelope Name'}
              </label>
              <input
                type="text"
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isPiggybank ? 'e.g. Vacation Fund, Emergency Savings' : 'e.g. Groceries, Rent, Fun Money'}
                className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-zinc-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                autoFocus
                required
              />
            </div>

            {/* Piggybank-specific fields */}
            {isPiggybank && (
              <>
                <div className="space-y-2">
                  <label htmlFor="monthly-contribution" className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                    Monthly Auto-Contribution *
                  </label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 dark:text-zinc-500 font-semibold">$</span>
                    <input
                      type="number"
                      id="monthly-contribution"
                      value={monthlyContribution}
                      onChange={(e) => setMonthlyContribution(e.target.value)}
                      placeholder="0.00"
                      step="0.01"
                      min="0"
                      className="w-full pl-8 pr-4 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-zinc-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                      required={isPiggybank}
                    />
                  </div>
                  <p className="text-xs text-gray-500 dark:text-zinc-500">
                    This amount will be automatically added each month and deducted from Available to Budget
                  </p>
                </div>

                <div className="space-y-2">
                  <label htmlFor="target-amount" className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                    Target Goal (Optional)
                  </label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 dark:text-zinc-500 font-semibold">$</span>
                    <input
                      type="number"
                      id="target-amount"
                      value={targetAmount}
                      onChange={(e) => setTargetAmount(e.target.value)}
                      placeholder="0.00"
                      step="0.01"
                      min="0"
                      className="w-full pl-8 pr-4 py-3 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-zinc-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                    />
                  </div>
                  <p className="text-xs text-gray-500 dark:text-zinc-500">
                    Set a savings goal to track progress
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="block text-sm font-medium text-gray-700 dark:text-zinc-300">
                    Color
                  </label>
                  <div className="grid grid-cols-6 gap-2">
                    {[
                      { value: '#3B82F6', label: 'Blue' },
                      { value: '#10B981', label: 'Green' },
                      { value: '#F59E0B', label: 'Amber' },
                      { value: '#EF4444', label: 'Red' },
                      { value: '#8B5CF6', label: 'Purple' },
                      { value: '#EC4899', label: 'Pink' }
                    ].map((option) => (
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
              </>
            )}

            {/* Actions */}
            <div className="pt-4 flex gap-3">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="flex-1 py-3 px-4 rounded-xl border border-gray-200 dark:border-zinc-700 text-gray-600 dark:text-zinc-400 font-semibold bg-white dark:bg-zinc-800 hover:bg-gray-50 dark:hover:bg-zinc-700 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!name.trim() || (isPiggybank && !monthlyContribution) || isSubmitting}
                className={`flex-1 py-3 px-4 rounded-xl font-semibold shadow-sm text-white transition-colors ${
                  name.trim() && (!isPiggybank || monthlyContribution) && !isSubmitting ? 'bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600' : 'bg-gray-300 dark:bg-zinc-600 cursor-not-allowed'
                }`}
              >
                {isSubmitting ? 'Creating...' : (isPiggybank ? 'Create Piggybank' : 'Create Envelope')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
