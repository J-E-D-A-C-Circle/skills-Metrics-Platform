// Route /importance · Role Skill Importance (HODs set which skills matter for each role) · drawn by components/admin/SMImportance.tsx
// Every route file just mounts components/AppRouter.jsx; the URL decides what SkillMatrixApp shows.
import AppRouter from '@/components/AppRouter';

export const metadata = {
  title: 'Role Skill Importance · DVLA Skill Matrix & Assessment Platform',
};

export default function ImportancePage() {
  return <AppRouter initialPage="importance" />;
}
