import { useState, useEffect } from 'react';
import Header from './components/Header';
import Hero from './components/Hero';
import Dashboard from './components/Dashboard';
import Chatbot from './components/Chatbot';
import { supabase } from './lib/api';

import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import QualificationExam from './components/QualificationExam';
import PasswordChangeModal from './components/PasswordChangeModal';

import { UserProvider, useUser } from './contexts/UserContext';
import { isViewer } from './lib/ncrRoles';

/* 088② 프로필 새 비밀번호 규칙 — 강제 변경 창(PasswordChangeModal.jsx:23-25)·Header 와 같은 10자·같은 특수문자 목록·확인 일치.
   검사한 값 그대로(trim 없이) Auth 에 보낸다. */
const NEW_PW_MIN = 10;
const NEW_PW_SPECIAL = /[!@#$%^&*(),.?":{}|<>]/;

// AppContent uses the UserContext to manage UI state
const AppContent = () => {
    const { user, login, logout, signup, loading: authLoading, migrateUser } = useUser();
    const navigate = useNavigate();
    
    // 🚨 Session Storage 연동: F5 새로고침 우회 원천 차단
    const [forcePasswordChange, setForcePasswordChange] = useState(() => {
        return sessionStorage.getItem('force_pw_change') === 'true';
    });

    // User management state for Dashboard admin view
    const [users, setUsers] = useState([]);

    // Migration state
    const [migrationState, setMigrationState] = useState(null);

    // Login attempts state
    const [loginAttempts, setLoginAttempts] = useState(0);

    const fetchAllUsers = async () => {
        try {
            const { data, error } = await supabase.from('users').select('*').order('id', { ascending: true });
            if (!error && data) {
                setUsers(data);
            }
        } catch (error) {
            console.error('Failed to fetch users:', error);
        }
    };

    // Only load all users if the logged-in user is an admin
    useEffect(() => {
        if (user?.isAdmin) {
             fetchAllUsers();
        }
    }, [user?.id, user?.isAdmin]);

    const handleLogin = async (email, password) => {
        if (loginAttempts >= 5) {
            alert('비밀번호 5회 연속 오류로 인해 보안상 로그인이 차단되었습니다.\n부서 관리자에게 문의해 주세요.');
            return;
        }

        try {
            const { user: authUser } = await login(email, password);
            setLoginAttempts(0); // Reset on success

            /* Staging의 AI/실업무 시험계정만 초기비밀번호 강제변경에서 제외한다.
               app_metadata는 Auth Admin만 설정할 수 있어 사용자가 스스로 예외 표식을 만들 수 없다. */
            const isTestAccount = authUser?.app_metadata?.qms_test_account === true;
            if (password === '123456' && !isTestAccount) {
                sessionStorage.setItem('force_pw_change', 'true');
                setForcePasswordChange(true);
            } else {
                sessionStorage.removeItem('force_pw_change');
                setForcePasswordChange(false);
            }
        } catch (err) {
            if (err.code === 'MIGRATION_REQUIRED') {
                setMigrationState({ email: err.legacyEmail });
            } else {
                setLoginAttempts(prev => prev + 1);
                const remaining = Math.max(0, 4 - loginAttempts);
                
                if (remaining === 0) {
                    alert('비밀번호를 5회 잘못 입력하셨습니다.\n보안 조치로 인해 로그인이 일시 차단됩니다. 관리자에게 문의해주세요.');
                } else {
                    alert(`로그인 실패: ${err.message || '이메일 또는 비밀번호가 올바르지 않습니다.'}\n\n⚠️ 주의: 앞으로 ${remaining}회 더 실패 시 계정이 차단됩니다.`);
                }
            }
        }
    };

    const handleSignup = async (userData) => {
        try {
            await signup(userData.email, userData.password, userData);
            alert('회원가입이 완료되었습니다!\n승인 후 로그인 가능합니다.');
            if (user?.isAdmin) fetchAllUsers();
        } catch (err) {
            alert('회원가입 실패: ' + err.message);
        }
    };

    const handleLogout = async () => {
        try {
            await logout();
        } catch (err) {
            console.error('Logout error:', err);
        }
    };

    const handlePasswordChangeComplete = async () => {
        await handleLogout();
        sessionStorage.removeItem('force_pw_change');
        setForcePasswordChange(false);
        navigate('/', { replace: true }); 
    };

    const handleUpdateProfile = async (updatedData) => {
        if (!user) return false;
        const text = (v) => (typeof v === 'string' ? v : '');
        const newPassword = text(updatedData?.password);
        const confirmPassword = text(updatedData?.confirmPassword);
        const currentPassword = text(updatedData?.currentPassword);   // 088① 다듬지 않고 재인증에만 쓴다(저장·로그·안내 금지)
        // 088① 새 비밀번호·확인이 모두 비면 이름·직급만 저장 — 재인증·Auth 호출 없음
        const isPasswordChange = newPassword !== '' || confirmPassword !== '';

        if (isPasswordChange) {
            const problem = currentPassword === '' ? '현재 비밀번호를 입력해 주십시오.'
                : newPassword.length < NEW_PW_MIN ? `새 비밀번호는 ${NEW_PW_MIN}자 이상이어야 합니다.`
                : !NEW_PW_SPECIAL.test(newPassword) ? '새 비밀번호에 특수문자를 1개 이상 넣어 주십시오.'
                : newPassword !== confirmPassword ? '새 비밀번호와 확인 값이 일치하지 않습니다.' : '';
            if (problem) {
                alert(problem + '\n이름·직급과 비밀번호 모두 저장하지 않았습니다.');
                return false;
            }
            /* 088① 현재 비밀번호 재인증(강제 변경 창과 같은 getUser→signInWithPassword)이 성공해야만 프로필 DB→Auth 를 쓴다.
               세션 확인·재인증이 실패하거나 결과가 불명확하면 이름·직급도 저장하지 않는다. */
            try {
                const { data: authData, error: userError } = await supabase.auth.getUser();
                const email = authData?.user?.email;
                if (userError || !email) {
                    alert('로그인 상태를 확인할 수 없어 이름·직급과 비밀번호 모두 저장하지 않았습니다. 다시 로그인한 뒤 변경해 주십시오.');
                    return false;
                }
                const { error: verifyError } = await supabase.auth.signInWithPassword({ email, password: currentPassword });
                if (verifyError) {
                    alert('현재 비밀번호 확인에 실패해 이름·직급과 비밀번호 모두 저장하지 않았습니다. 현재 비밀번호를 확인해 주십시오.');
                    return false;
                }
            } catch {
                alert('현재 비밀번호 확인 결과를 알 수 없어 이름·직급과 비밀번호 모두 저장하지 않았습니다. 다시 로그인해 상태를 확인한 뒤 시도해 주십시오.');
                return false;
            }
        }

        let profileSaved = false;
        try {
            // 부서·승인상태·비밀번호는 프로필 저장 payload에서 제외한다.
            const profilePayload = { name: updatedData.name, rank: updatedData.rank };
            const { data, error } = await supabase.from('users').update(profilePayload).eq('auth_id', user.id).select('auth_id');
            if (error) throw error;
            if (data?.length !== 1) throw new Error('프로필 갱신 대상이 확인되지 않았습니다.');
            profileSaved = true;

            if (isPasswordChange) {
                const { error: authError } = await supabase.auth.updateUser({ password: newPassword });
                if (authError) {
                    alert('프로필은 저장됐지만 비밀번호 변경은 실패했습니다. 이전 시도에서 비밀번호가 이미 바뀌었을 수 있으니 로그인 상태를 확인하고, 불확실하면 관리자에게 문의하세요.\n' + authError.message);
                    return false;
                }
                // 086: public.users.password 평문 동기화 제거 — 비밀번호는 Auth만 보관
            }

            alert(isPasswordChange
                ? '프로필 및 비밀번호가 수정되었습니다. 다음 로그인부터 새 비밀번호를 사용하세요.'
                : '프로필이 수정되었습니다. (새로고침 시 반영)');
            return true;
        } catch (err) {
            // 088① 프로필 저장 뒤 Auth 변경이 예외로 끝나면 비밀번호가 바뀌었는지 알 수 없다 — 부분 성공·결과 불명확으로 알린다
            alert(profileSaved
                ? '프로필은 저장됐지만 비밀번호 변경 결과를 확인하지 못했습니다. 다시 로그인해 어느 비밀번호가 맞는지 확인하고, 불확실하면 관리자에게 문의하세요.'
                : '수정 실패: ' + err.message);
            return false;
        }
    };

    // Dashboard User Control Functions
    const handleAddMember = async (newUser) => {
        const memberData = {
            ...newUser,
            date: new Date().toISOString().split('T')[0],
            status: 'Active'
        };
        try {
            const { error } = await supabase.from('users').insert([memberData]);
            if (error) throw error;
            await fetchAllUsers(); 
        } catch (error) {
            alert('회원 추가 실패: ' + error.message);
        }
    };

    const handleDeleteUser = async (id) => {
        if (window.confirm('정말 이 회원을 삭제하시겠습니까?')) {
            try {
                const { error } = await supabase.from('users').delete().eq('id', id);
                if (error) throw error;
                await fetchAllUsers(); 
            } catch (error) {
                alert('삭제 실패: ' + error.message);
            }
        }
    };

    const handleEditUser = async (updatedUser) => {
        try {
            // 비밀번호 변경 여부 파악 (빈 문자열이 아니면 변경 대상)
            const isPasswordChange = updatedUser.password && updatedUser.password.trim() !== '';

            if (isPasswordChange) {
                // 1. 현재 관리자의 세션 토큰 취득
                const { data: { session } } = await supabase.auth.getSession();
                if (!session) throw new Error("유효한 세션이 없습니다.");
                
                // 2. 로컬 Express API 서버(server.js POST /api/admin-update-member) 호출
                const response = await fetch('/api/admin-update-member', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${session.access_token}`
                    },
                    body: JSON.stringify({
                        auth_id: updatedUser.auth_id,
                        email: updatedUser.email,
                        password: updatedUser.password.trim(),
                        name: updatedUser.name,
                        role: updatedUser.role,
                        rank: updatedUser.rank,
                        company: updatedUser.company,
                        status: updatedUser.status,
                        is_admin: updatedUser.is_admin === true // v10.2 관리자 축
                    })
                });
                
                const responseData = await response.json();
                if (!response.ok) {
                    throw new Error(responseData.error || 'Serverless API 요청 중 오류가 발생했습니다.');
                }
            } else {
                // 비밀번호 변경이 없는 일반 정보 수정은 기존처럼 DB만 직접 업데이트
                // eslint-disable-next-line no-unused-vars
                const { id, auth_id, password, ...updatePayload } = updatedUser;
                const { error } = await supabase.from('users').update(updatePayload).eq('id', id);
                if (error) throw error;
            }

            await fetchAllUsers();
            alert('회원 정보가 성공적으로 수정되었습니다.');
        } catch (error) {
            alert('수정 실패: ' + error.message);
        }
    };

    if (authLoading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-slate-50">
                <div className="text-xl font-medium text-slate-500 animate-pulse">인증 정보를 불러오는 중입니다...</div>
            </div>
        );
    }

    return (
        <div className="min-h-screen flex flex-col">
            {forcePasswordChange && <PasswordChangeModal onComplete={handlePasswordChangeComplete} />}

            <Routes>
                <Route path="/exam" element={isViewer(user) ? <Navigate to="/" replace /> : <QualificationExam />} />
                <Route path="/" element={
                    <>
                        <Header isLoggedIn={!!user} onLogout={handleLogout} currentUser={user} onUpdateProfile={handleUpdateProfile} />
                        <main className="flex-grow">
                            {user ? (
                                <Dashboard
                                    user={user}
                                    isAdmin={user.isAdmin}
                                    members={users}
                                    onDeleteMember={handleDeleteUser}
                                    onEditMember={handleEditUser}
                                    onAddMember={handleAddMember}
                                    onRefresh={fetchAllUsers}
                                />
                            ) : (
                                <Hero 
                                    onLogin={handleLogin} 
                                    onSignup={handleSignup} 
                                    migrationState={migrationState}
                                    onMigrate={migrateUser}
                                    onCancelMigration={() => setMigrationState(null)}
                                />
                            )}
                            {!isViewer(user) && <Chatbot />}
                        </main>
                        <footer className="bg-slate-50 border-t border-slate-200 py-6 text-center text-sm text-slate-500">
                            © {new Date().getFullYear()} (주)신우밸브. All rights reserved.
                        </footer>
                    </>
                } />
                {/* 042 P8 — 구 「종합분석현황」 주소는 새 대시보드로 넘긴다.
                    히스토리에 남기지 않는다(replace) — 뒤로가기로 없어진 화면에 다시 들어가면 안 된다. */}
                <Route path="/inspection-analysis" element={<Navigate to="/#inbound_overview" replace />} />
                {/* 073 — 없는 주소(예: /abc)는 첫 화면으로. 흰 화면 방지 · 해시 탭(#ncr_ledger 등)은 "/" 안에서 처리 */}
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
        </div>
    );
};

// Root App Component
function App() {
    return (
        <UserProvider>
            <AppContent />
        </UserProvider>
    );
}

export default App;
