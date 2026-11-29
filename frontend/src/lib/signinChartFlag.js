// Flag for the Admin Overview Sign-in activity chart (OFF unless exactly '1').
export const signinChartFlagEnabled = (env = import.meta.env) => env?.VITE_ADMIN_SIGNIN_CHART_ENABLED === '1';
