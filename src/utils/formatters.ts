const USD_CURRENCY_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
});

export const formatCurrency = (amount: number): string => {
  return USD_CURRENCY_FORMATTER.format(amount);
};
