import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
    // eslint-disable-next-line no-unused-vars
    PieChart, Pie, Cell, BarChart, Bar, Legend, Area, ComposedChart
} from 'recharts';
import {
    Box, Package, ClipboardCheck, AlertTriangle, XCircle, Activity,
    Settings, CheckCircle, HelpCircle, ChevronRight, ChevronDown,
    MoreHorizontal, User, RefreshCw, MessageSquare,
    Plus, Trash2, Edit, X, Upload, FileText, LayoutDashboard, Search,
    Monitor, Save, Filter, Menu
} from 'lucide-react';
import Chatbot from './Chatbot';
import UserManagement from './UserManagement';
import ProgressModal from './ProgressModal';
import * as XLSX from 'xlsx';
import popupImage from '../assets/popup.png';
import NoticeBoard from './NoticeBoard';
import DevNotes from './DevNotes';
import Suggestions from './Suggestions';
import PostApproval from './PostApproval';
import ResourceRoom from './ResourceRoom';
import { listCurrentResources } from '../lib/resourceFiles';
import { canManageResources } from '../lib/resourceBoard';
import { isFullOperator } from '../lib/operatorIdentity';
import WeeklyReport from './WeeklyReport';
import WeeklyStatus from './WeeklyStatus';
import CalendarView from './CalendarView';
import { api } from '../lib/api';
import ProcessInspectionDashboard from './ProcessInspectionDashboard';
import ProcessHistory from './ProcessHistory';
import ProcessAnalysis from './ProcessAnalysis';
import WorkplaceAnalysis from './WorkplaceAnalysis';
import EquipmentAnalysis from './EquipmentAnalysis';
import ModelCategoryAnalysis from './ModelCategoryAnalysis';
import InboundOverview from './InboundOverview';
import InboundSuppliers from './InboundSuppliers';
import InboundItems from './InboundItems';
import InboundRecords from './InboundRecords';
import NCRCreate from './NCRCreate';
import NCRInbox from './NCRInbox';
import NCRLedger from './NCRLedger';
import NCRLegacy from './NCRLegacy';
import NCRDashboard from './NCRDashboard';
import { myTurnV101 as ncrMyTurnCheck, fetchNcrSettings } from './NCRDetail';
import { isViewer } from '../lib/ncrRoles';

/* 261210 부서별 · 열람 메뉴(테스트웹 087 · 261201 규칙을 메인에 맞춤). 사이드바 · 본문 · 주소창(#) 직접 진입이 모두 이 판정 하나를 쓴다.
   품질보증부 · 운영 계정(isFullOperator) · 관리자(is_admin)는 지금처럼 전부. 관리자 화면 3개는 메인 기존 판정(isAdmin · canManagePosts)이 그대로 정한다. */
const NON_QA_TABS = ['home', 'notices', 'resources', 'suggestions', 'ai_news', 'ncr_inbox', 'ncr_ledger', 'ncr_legacy', 'ncr_dashboard'];
const INBOUND_TABS = ['inbound_overview', 'inbound_analysis', 'inspection_analysis', 'inbound_suppliers', 'inbound_items', 'inbound_status', 'inbound_history', 'inbound_records'];
const READER_TABS = ['home', 'notices', 'resources', 'ai_news', 'ncr_dashboard', 'ncr_ledger', 'ncr_legacy', ...INBOUND_TABS];   // 261219 차장 — 열람 · 경영진도 인수검사 보기(「지금 동기화」 막기와 한 꾸러미)
const EXEC_TABS = [...READER_TABS, 'weekly_status'];   // 261219 차장 — 경영진(viewer)은 주간업무현황도
const ADMIN_TABS = ['post_approval', 'members', 'settings_home'];
const canOpenTab = (tab, fullMenu, reader) =>
    reader ? (reader === 'viewer' ? EXEC_TABS : READER_TABS).includes(tab) : (fullMenu || NON_QA_TABS.includes(tab) || ADMIN_TABS.includes(tab));
import CertAalberts from './CertAalberts';
import ApprovalReview from './ApprovalReview';
import AiNews from './AiNews';
// --- Helper Functions ---

// Helper: Convert Excel Serial Date to YYYY-MM-DD
const formatDate = (val) => {
    if (!val) return '2025-01-01'; // Fallback

    // If it's a number (Excel serial date), convert it
    // Excel base date: 1899-12-30
    if (typeof val === 'number') {
        const date = new Date(Math.round((val - 25569) * 86400 * 1000));
        return date.toISOString().split('T')[0];
    }

    // If it's a string, ensure it's YYYY-MM-DD
    if (typeof val === 'string') {
        // If looks like numeric string "45992"
        if (!isNaN(Number(val)) && !val.includes('-')) {
            const date = new Date(Math.round((Number(val) - 25569) * 86400 * 1000));
            return date.toISOString().split('T')[0];
        }
        return val;
    }
    return '2025-01-01';
};

// --- Sub-components for Views ---

const PlaceholderView = ({ title, icon: Icon }) => (
    <div className="flex flex-col items-center justify-center h-[600px] text-slate-400 animate-fade-in">
        <div className="bg-slate-100 p-6 rounded-full mb-4">
            <Icon className="w-12 h-12" />
        </div>
        <h2 className="text-2xl font-bold text-slate-600 mb-2">{title}</h2>
        <p>해당 기능은 현재 개발 중입니다.</p>
    </div>
);

const InquiryManagement = ({ isAdmin, user }) => {
    const [inquiries, setInquiries] = useState([]);
    const [selectedInquiry, setSelectedInquiry] = useState(null);
    const [newMessage, setNewMessage] = useState('');
    const messagesEndRef = useRef(null);

    useEffect(() => {
        fetchInquiries();
        const interval = setInterval(fetchInquiries, 1000); // Polling every 1s for real-time feel
        return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sync selectedInquiry with updated inquiries list
    useEffect(() => {
        if (selectedInquiry) {
            const updated = inquiries.find(i => i.id === selectedInquiry.id);
            if (updated && JSON.stringify(updated.messages) !== JSON.stringify(selectedInquiry.messages)) {
                setSelectedInquiry(updated);
            }
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [inquiries]);

    // Scroll to bottom only when messages change
    useEffect(() => {
        if (selectedInquiry) {
            messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedInquiry?.messages?.length]);

    const fetchInquiries = async () => {
        try {
            const response = await fetch('/inquiries');
            if (response.ok) {
                const data = await response.json();
                // Ensure data is array
                let inquiriesArray = Array.isArray(data) ? data : [];

                // Filter for non-admins: only show own inquiries
                if (!isAdmin && user) {
                    inquiriesArray = inquiriesArray.filter(inq =>
                        inq.author === user.name || // Match by name (legacy)
                        inq.userId === user.id ||   // Match by ID (preferred)
                        (inq.messages && inq.messages.some(m => m.sender === 'user' && m.author === user.name)) // fallback
                    );
                }

                // Sort by date/id descending (newest first)
                setInquiries(inquiriesArray.sort((a, b) => b.id - a.id));
            }
        } catch (error) {
            console.error('Failed to fetch inquiries:', error);
        }
    };

    const handleSendMessage = async (e) => {
        e.preventDefault();
        if (!newMessage.trim() || !selectedInquiry) return;

        const message = {
            sender: isAdmin ? 'admin' : 'user', // Identify sender
            role: isAdmin ? 'assistant' : 'user', // Role for UI styling
            content: newMessage,
            timestamp: new Date().toISOString()
        };

        const updatedMessages = [...(selectedInquiry.messages || []), message];

        try {
            const response = await fetch(`/inquiries/${selectedInquiry.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ messages: updatedMessages })
            });

            if (response.ok) {
                const updatedInquiry = await response.json();

                // Update local state
                setInquiries(prev => prev.map(inq => inq.id === updatedInquiry.id ? updatedInquiry : inq));
                setSelectedInquiry(updatedInquiry);
                setNewMessage(''); // Clear input
            }
        } catch (error) {
            console.error('Failed to send message:', error);
        }
    };

    return (
        <div className="animate-fade-in h-[calc(100vh-140px)] flex gap-6">
            {/* Inquiry List */}
            <div className="w-1/3 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                <div className="p-4 border-b border-slate-100 bg-slate-50">
                    <h2 className="font-bold text-slate-900 flex items-center gap-2">
                        <div className="bg-primary-100 p-1.5 rounded-lg">
                            <MessageSquare className="w-4 h-4 text-primary-600" />
                        </div>
                        문의 목록
                        <span className="text-xs font-normal text-slate-500 bg-white px-2 py-0.5 rounded-full border border-slate-200">
                            {inquiries.length}
                        </span>
                    </h2>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                    {inquiries.length === 0 ? (
                        <div className="p-8 text-center text-slate-400 text-sm flex flex-col items-center">
                            <MessageSquare className="w-8 h-8 mb-2 opacity-20" />
                            접수된 문의가 없습니다.
                        </div>
                    ) : (
                        inquiries.map((inquiry) => (
                            <button
                                key={inquiry.id}
                                onClick={() => setSelectedInquiry(inquiry)}
                                className={`w-full p-4 text-left transition-colors hover:bg-slate-50 ${selectedInquiry?.id === inquiry.id ? 'bg-primary-50 border-l-4 border-primary-600' : 'border-l-4 border-transparent'}`}
                            >
                                <div className="flex justify-between items-start mb-1">
                                    <span className="font-medium text-slate-900 text-sm">{inquiry.author || inquiry.userName || '방문자'}</span>
                                    <span className="text-xs text-slate-400">{inquiry.date ? new Date(inquiry.date).toLocaleDateString() : ''}</span>
                                </div>
                                <p className="text-xs text-slate-500 line-clamp-1">
                                    {inquiry.messages && inquiry.messages.length > 0
                                        ? (inquiry.messages[inquiry.messages.length - 1].content || inquiry.messages[inquiry.messages.length - 1].text)
                                        : '메세지 없음'}
                                </p>
                                <div className="mt-2 flex gap-2">
                                    <span className={`text-[10px] px-2 py-0.5 rounded-full ${inquiry.status === 'Open' || inquiry.status === 'pending' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'}`}>
                                        {inquiry.status}
                                    </span>
                                    <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                                        ID: {String(inquiry.id).slice(-4)}
                                    </span>
                                </div>
                            </button>
                        ))
                    )}
                </div>
            </div>

            {/* Chat Detail */}
            <div className="flex-1 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                {selectedInquiry ? (
                    <>
                        <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-full bg-primary-100 flex items-center justify-center text-primary-600">
                                    <User className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="font-bold text-slate-900">{selectedInquiry.author || selectedInquiry.userName}</h3>
                                    <p className="text-xs text-slate-500">ID: {String(selectedInquiry.id).slice(-4)} • {selectedInquiry.date ? new Date(selectedInquiry.date).toLocaleString() : ''}</p>
                                </div>
                            </div>
                            <button className="text-xs flex items-center gap-1 text-slate-500 hover:text-slate-900 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-sm">
                                <CheckCircle className="w-3 h-3" />
                                상태 변경
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-slate-50/50">
                            {selectedInquiry.messages && selectedInquiry.messages.map((msg, idx) => (
                                <div key={idx} className={`flex ${(msg.role === 'user' || msg.sender === 'user') ? 'justify-start' : 'justify-end'}`}>
                                    <div className={`flex flex-col ${(msg.role === 'user' || msg.sender === 'user') ? 'items-start' : 'items-end'} max-w-[70%]`}>
                                        <div className={`px-4 py-2.5 rounded-2xl text-sm shadow-sm ${(msg.role === 'user' || msg.sender === 'user')
                                            ? 'bg-white border border-slate-200 text-slate-800 rounded-tl-none'
                                            : 'bg-primary-600 text-white rounded-tr-none'
                                            }`}>
                                            {msg.content || msg.text}
                                        </div>
                                        <span className="text-[10px] text-slate-400 mt-1 px-1">
                                            {(msg.role === 'user' || msg.sender === 'user') ? '고객' : 'AI 챗봇'} • {msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                                        </span>
                                    </div>
                                </div>
                            ))}
                            <div ref={messagesEndRef} />
                        </div>
                        <div className="p-4 border-t border-slate-100 bg-white">
                            <div className="p-4 border-t border-slate-100 bg-white">
                                <form className="relative" onSubmit={handleSendMessage}>
                                    <input
                                        type="text"
                                        value={newMessage}
                                        onChange={(e) => setNewMessage(e.target.value)}
                                        placeholder="메세지를 입력하세요..."
                                        className="w-full pl-4 pr-12 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow"
                                    />
                                    <button
                                        type="submit"
                                        disabled={!newMessage.trim()}
                                        className={`absolute right-2 top-2 p-1.5 rounded-lg transition-colors ${newMessage.trim() ? 'bg-primary-600 text-white hover:bg-primary-700' : 'bg-slate-200 text-white cursor-not-allowed'}`}
                                    >
                                        <ChevronRight className="w-4 h-4" />
                                    </button>
                                </form>
                            </div>
                        </div>
                    </>
                ) : (
                    <div className="h-full flex flex-col items-center justify-center text-slate-400">
                        <div className="bg-slate-50 p-6 rounded-full mb-4">
                            <MessageSquare className="w-12 h-12 text-slate-300" />
                        </div>
                        <h3 className="text-lg font-medium text-slate-600">문의 내용 확인</h3>
                        <p className="text-sm mt-1">좌측 목록에서 문의를 선택하여 대화 내용을 확인하세요.</p>
                    </div>
                )}
            </div>
        </div>
    );
};


const HomepageSettings = () => {
    const [popupEnabled, setPopupEnabled] = useState(true);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);

    useEffect(() => {
        fetchSettings();
    }, []);

    const fetchSettings = async () => {
        try {
            const res = await api.fetch('/settings/global');
            if (res.ok) {
                const data = await res.json();
                setPopupEnabled(data.popupEnabled);
                setError(null);
            } else if (res.status === 404) {
                setError('서버 재시작이 필요합니다. (새로운 설정 적용을 위해 터미널에서 npm run start를 다시 실행해주세요)');
            } else {
                throw new Error('Failed to fetch settings');
            }
        } catch (error) {
            console.error('Failed to fetch settings:', error);
            setError('설정을 불러오는 중 오류가 발생했습니다.');
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const res = await api.fetch('/settings/global', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: { id: 'global', popupEnabled }
            });

            if (res.ok) {
                alert('설정이 저장되었습니다.');
                setError(null);
            } else if (res.status === 404) {
                setError('서버 재시작이 필요합니다. (새로운 설정 적용을 위해 터미널에서 npm run start를 다시 실행해주세요)');
                alert('서버 재시작이 필요합니다.');
            } else {
                throw new Error('Failed to save');
            }
        } catch (error) {
            console.error('Save error:', error);
            alert('설정 저장 중 오류가 발생했습니다.');
            setError('설정 저장 중 오류가 발생했습니다.');
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <div className="p-8 text-center text-slate-500">설정을 불러오는 중...</div>;

    return (
        <div className="space-y-6 animate-fade-in">
            <h1 className="text-2xl font-bold text-slate-900">홈페이지 설정</h1>

            {error && (
                <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-200 flex items-center gap-3">
                    <AlertTriangle className="w-5 h-5 flex-shrink-0" />
                    <span className="font-medium">{error}</span>
                </div>
            )}

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden text-left">
                <div className="p-6 border-b border-slate-100 bg-slate-50">
                    <h3 className="font-bold text-slate-800 flex items-center gap-2">
                        <Monitor className="w-5 h-5 text-indigo-600" />
                        메인 팝업 설정
                    </h3>
                    <p className="text-sm text-slate-500 mt-1">대시보드 접속 시 표시되는 공지 팝업을 관리합니다.</p>
                </div>
                <div className="p-8">
                    <div className="flex items-center justify-between max-w-2xl">
                        <div>
                            <h4 className="font-medium text-slate-900">팝업 표시</h4>
                            <p className="text-sm text-slate-500 mt-1">활성화 시 모든 사용자에게 로그인 직후 팝업이 표시됩니다.</p>
                        </div>
                        <button
                            onClick={() => setPopupEnabled(!popupEnabled)}
                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 ${popupEnabled ? 'bg-primary-600' : 'bg-slate-200'}`}
                        >
                            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${popupEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
                        </button>
                    </div>
                </div>
                <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
                    <button
                        onClick={handleSave}
                        disabled={saving}
                        className="flex items-center px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors shadow-sm disabled:opacity-50"
                    >
                        <Save className="w-4 h-4 mr-2" />
                        {saving ? '저장 중...' : '변경사항 저장'}
                    </button>
                </div>
            </div>
        </div>
    );
};

const Popup = ({ onClose }) => {
    const [dontShowToday, setDontShowToday] = useState(false);

    const handleClose = () => {
        if (dontShowToday) {
            const today = new Date().toISOString().split('T')[0];
            localStorage.setItem(`hidePopup_${today}`, 'true');
        }
        onClose();
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm animate-fade-in">
            <div className="bg-white rounded-xl shadow-2xl overflow-hidden max-w-5xl w-full mx-4 flex flex-col animate-scale-in relative">
                <button
                    onClick={handleClose}
                    className="absolute top-4 right-4 bg-white/80 p-1 rounded-full text-slate-600 hover:text-slate-900 z-10"
                >
                    <X className="w-6 h-6" />
                </button>
                <div className="relative w-full">
                    <img
                        src={popupImage}
                        alt="Promotional Popup"
                        className="w-full h-auto object-contain max-h-[70vh]"
                    />
                </div>
                <div className="p-4 bg-slate-100 flex justify-between items-center border-t border-slate-200">
                    <label className="flex items-center gap-2 cursor-pointer text-sm text-slate-600 select-none">
                        <input
                            type="checkbox"
                            checked={dontShowToday}
                            onChange={(e) => setDontShowToday(e.target.checked)}
                            className="rounded border-slate-300 text-primary-600 focus:ring-primary-500 w-4 h-4"
                        />
                        오늘 하루 열지 않기
                    </label>
                    <button
                        onClick={handleClose}
                        className="px-4 py-2 bg-slate-800 text-white text-sm rounded-lg hover:bg-slate-900 transition-colors"
                    >
                        닫기
                    </button>
                </div>
            </div>
        </div>
    );
};

const Home = ({ setActiveTab }) => {
    const [notices, setNotices] = useState([]);
    const [resources, setResources] = useState([]);
    const [resourceError, setResourceError] = useState('');

    useEffect(() => {
        /* v10.2 (260829 실측) — 두 조회를 Promise.all 한 덩어리로 묶으면, 한쪽 표가 없을 때
           (스테이징에 resources 표 미생성 → PostgREST 404) 나머지 한쪽까지 통째로 사라진다.
           재현 결과: 자료실 표가 없다는 이유만으로 공지사항 목록도 함께 비었다.
           두 목록은 서로 관계가 없으므로 표마다 따로 읽고, 실패한 쪽만 빈 채로 둔다. */
        const load = async (path, set) => {
            try {
                const res = await api.fetch(path);
                if (!res.ok) return;
                const data = await res.json();
                set((data || []).sort((a, b) => b.id - a.id).slice(0, 5));
            } catch (error) {
                console.warn(`[홈] ${path} 조회 실패 — 이 목록만 비웁니다.`, error);
            }
        };
        const loadResources = async () => {
            try {
                setResources(await listCurrentResources());
                setResourceError('');
            } catch (error) {
                console.warn('[홈] 자료실 조회 실패', error);
                setResources([]);
                setResourceError('자료실을 불러오지 못했습니다 · 다시 시도');
            }
        };
        const fetchData = async () => {
            await Promise.allSettled([
                load('/notices', setNotices),
                loadResources()
            ]);
        };
        fetchData();
    }, []);

    return (
        <div className="space-y-6 animate-fade-in">
            <h1 className="text-2xl font-bold text-slate-900">메인화면</h1>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Notice Board */}
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden h-96 flex flex-col">
                    <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                        <div className="flex items-center gap-2">
                            <div className="bg-blue-100 p-1.5 rounded-lg">
                                <AlertTriangle className="w-4 h-4 text-blue-600" />
                            </div>
                            <h3 className="font-bold text-slate-800">공지사항</h3>
                        </div>
                        <button onClick={() => setActiveTab('notices')} className="text-xs text-slate-500 hover:text-primary-600 flex items-center">
                            <Search className="w-3 h-3 mr-1" />
                            상세보기
                        </button>
                    </div>
                    <div className="flex-1 overflow-auto">
                        <table className="min-w-full divide-y divide-slate-100">
                            <thead className="bg-slate-50 sticky top-0">
                                <tr>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-slate-500 uppercase whitespace-nowrap w-12">No</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-slate-500 uppercase whitespace-nowrap w-16">구분</th>
                                    <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase w-full">공지제목</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-slate-500 uppercase whitespace-nowrap w-20">작성자</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-slate-500 uppercase whitespace-nowrap w-24">등록일자</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {notices.length === 0 ? (
                                    <tr><td colSpan="5" className="py-10 text-center text-slate-400 text-xs">등록된 공지가 없습니다.</td></tr>
                                ) : (
                                    notices.map((notice) => (
                                        <tr key={notice.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => setActiveTab('notices')}>
                                            <td className="px-4 py-3 text-xs text-slate-500 text-center">{notice.id}</td>
                                            <td className="px-4 py-3 text-center whitespace-nowrap">
                                                <span className={`px-2 py-0.5 text-[10px] rounded-full font-medium ${notice.type === 'MES' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>
                                                    {notice.type}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3 text-sm text-slate-800 line-clamp-1">{notice.title}</td>
                                            <td className="px-4 py-3 text-xs text-slate-500 text-center">{notice.author}</td>
                                            <td className="px-4 py-3 text-xs text-slate-400 text-center whitespace-nowrap">{notice.date}</td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Resource Room */}
                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden h-96 flex flex-col">
                    <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                        <div className="flex items-center gap-2">
                            <div className="bg-green-100 p-1.5 rounded-lg">
                                <FileText className="w-4 h-4 text-green-600" />
                            </div>
                            <h3 className="font-bold text-slate-800">자료실</h3>
                        </div>
                        <button onClick={() => setActiveTab('resources')} className="text-xs text-slate-500 hover:text-primary-600 flex items-center">
                            <Search className="w-3 h-3 mr-1" />
                            상세보기
                        </button>
                    </div>
                    <div className="flex-1 overflow-auto">
                        <table className="min-w-full divide-y divide-slate-100">
                            <thead className="bg-slate-50 sticky top-0">
                                <tr>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-slate-500 uppercase whitespace-nowrap w-12">No</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-slate-500 uppercase whitespace-nowrap w-16">구분</th>
                                    <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase w-full">자료제목</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-slate-500 uppercase whitespace-nowrap w-20">작성자</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-slate-500 uppercase whitespace-nowrap w-24">등록일자</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {resourceError ? (
                                    <tr><td colSpan="5" className="py-10 text-center text-red-600 text-xs"><button type="button" onClick={() => setActiveTab('resources')} className="underline">{resourceError}</button></td></tr>
                                ) : resources.length === 0 ? (
                                    <tr><td colSpan="5" className="py-10 text-center text-slate-400 text-xs">등록된 자료가 없습니다.</td></tr>
                                ) : (
                                    resources.map((resource, index) => (
                                        <tr key={resource.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => setActiveTab('resources')}>
                                            <td className="px-4 py-3 text-xs text-slate-500 text-center">{resources.length - index}</td>
                                            <td className="px-4 py-3 text-center whitespace-nowrap">
                                                <span className="px-2 py-0.5 text-[10px] rounded-full font-medium bg-green-100 text-green-700">
                                                    {resource.category_label}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3 text-sm text-slate-800 line-clamp-1">{resource.title}</td>
                                            <td className="px-4 py-3 text-xs text-slate-500 text-center">{resource.registered_by_name}</td>
                                            <td className="px-4 py-3 text-xs text-slate-400 text-center whitespace-nowrap">{resource.created_at ? new Date(resource.created_at).toLocaleDateString('ko-KR') : '-'}</td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
};

const Dashboard = ({ user, isAdmin, members, onDeleteMember, onEditMember, onAddMember, onRefresh }) => {
    const canManagePosts = isFullOperator(user) || (user?.status === 'Active' && user?.legacy_post_manager === true);
    const reader = isViewer(user) && user.role;   // 'reader' · 'viewer' · false — 261219 차장: 경영진 = 열람 6개 + 주간업무현황(261210 「같은 6개」에서 바뀜)
    const isQa = String(user?.company ?? '').trim() === '품질보증부';   // DB 규칙처럼 앞뒤 공백을 떼고 비교
    const fullMenu = isQa || isFullOperator(user) || isAdmin === true;
    const can = (tab) => canOpenTab(tab, fullMenu, reader);
    /* 261218 성적서 관리 = 승인된 품질보증부만 — 자료실 관리 조건에서 운영 계정을 뺀 것 (DB 정책 cert_ledger_select_quality_active 와 같음) */
    const canSeeCert = canManageResources(user) && !isFullOperator(user);
    // eslint-disable-next-line no-unused-vars
    const navigate = useNavigate();
    const getInitialTab = () => {
        const hash = window.location.hash.replace('#', '');
        if (hash === 'resources-video' || hash === 'resources-guide') return 'resources'; // 자료실 「동영상」·「안내지」 탭 바로가기(탭 고르기는 ResourceRoom)
        return hash ? hash : 'home';
    };
    const [activeTab, setActiveTab] = useState(getInitialTab); // Default to home (or current hash)
    const [ncrInboxTarget, setNcrInboxTarget] = useState(null);
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    useEffect(() => { setIsMenuOpen(false); }, [activeTab]);   // 070 N6 폰에서 메뉴를 고르면 닫힘(데스크톱 aside는 늘 lg:block이라 영향 없음)
    const [mainExpanded, setMainExpanded] = useState(true);
    const [inboundExpanded, setInboundExpanded] = useState(true);
    const [processExpanded, setProcessExpanded] = useState(true);
    const [adminExpanded, setAdminExpanded] = useState(true);
    const [ncrExpanded, setNcrExpanded] = useState(true);
    const [certExpanded, setCertExpanded] = useState(true);
    const [showPopup, setShowPopup] = useState(false);

    /* NCR Phase 4: 결재함 사이드바 배지 — 내 차례 건수(결재 가능 + 내 반려 문서) */
    const [ncrSettings, setNcrSettings] = useState(null); // 없어도 canApprove가 기본 true로 간주
    const [ncrMyTurn, setNcrMyTurn] = useState(0);

    useEffect(() => { fetchNcrSettings().then(setNcrSettings).catch(() => {}); }, []);

    useEffect(() => {
        let alive = true;
        const refresh = () => {
            api.fetch('/ncr_reports')
                .then(r => r.json())
                .then(rows => {
                    if (!alive) return;
                    setNcrMyTurn((rows || []).filter(r => ncrMyTurnCheck(user, r, ncrSettings)).length);
                })
                .catch(() => {});
        };
        refresh(); // mount + activeTab 변경 시
        const timer = setInterval(refresh, 60000); // 60초 폴링
        return () => { alive = false; clearInterval(timer); };
    }, [activeTab, user, ncrSettings]);

    // [QA 적용본] 이탈 방지용 깃발 및 히스토리 제어 로직 
    const isPopStateRef = useRef(false);

    useEffect(() => {
        // [이중 잠금] 관리자도 아닌데 강제 상태 변조 시 홈으로 튕겨냄
        // v10.2(260830) — members·settings_home도 같은 잠금. 주소창 #members 직접 진입이 뚫려 있었다.
        if ((['members', 'settings_home'].includes(activeTab) && !isAdmin) || (activeTab === 'post_approval' && !canManagePosts) || (activeTab === 'cert_aalberts' && !canSeeCert) || (activeTab === 'approval' && !canSeeCert)) {
            console.warn(`Unauthorized access to ${activeTab} blocked.`);
            setActiveTab('home');
            return;
        }
        // 261210 — 사이드바 · 본문과 같은 판정. 숨긴 화면은 홈으로, 작성 화면은 결재함으로(열람은 홈).
        if (!canOpenTab(activeTab, fullMenu, reader)) {
            console.warn(`Unauthorized access to ${activeTab} blocked.`);
            setActiveTab(!reader && activeTab === 'ncr_create' ? 'ncr_inbox' : 'home');
            return;
        }

        // 1. 뒤로가기가 아니면 정상적으로 히스토리 스택 추가
        if (!isPopStateRef.current) {
            window.history.pushState({ tab: activeTab }, '', `#${activeTab}`);
        } else {
            // 뒤로가기로 왔으면 푸시 금지 후 플래그 리셋
            isPopStateRef.current = false;
        }

        const handlePopState = (event) => {
            isPopStateRef.current = true; // 뒤로가기 발생 플래그 켜기
            if (event.state && event.state.tab) {
                setActiveTab(event.state.tab);
            } else {
                setActiveTab('home');
                window.history.replaceState({ tab: 'home' }, '', '#home');
            }
        };

        window.addEventListener('popstate', handlePopState);
        return () => window.removeEventListener('popstate', handlePopState);
    }, [activeTab, isAdmin, canManagePosts, canSeeCert].concat(fullMenu, reader));   // 261219 앞 4개는 메인 성적서 잠금 시험(certAalbertsGate)이 글자 그대로 대조한다 — 부적합 메뉴 판정 2개는 뒤에 붙인다

    useEffect(() => {
        const checkPopup = async () => {
            const today = new Date().toISOString().split('T')[0];
            const hidePopup = localStorage.getItem(`hidePopup_${today}`);

            if (!hidePopup) {
                try {
                    const res = await api.fetch('/settings/global');
                    if (res.ok) {
                        const data = await res.json();
                        if (data.popupEnabled) {
                            setShowPopup(true);
                        }
                    }
                } catch (error) {
                    console.error('Popup check failed:', error);
                    setShowPopup(true);
                }
            }
        };
        checkPopup();
    }, []);

    const openNcrInInbox = (reportId) => {
        setNcrInboxTarget(reportId);
        setActiveTab('ncr_inbox');
    };

    const renderContent = () => {
        if (!can(activeTab)) return null;   // 261210 — 주소창 직접 진입도 그리기 전에 같은 판정으로 막는다
        switch (activeTab) {
            case 'home': return <Home setActiveTab={setActiveTab} />;
            case 'notices': return <NoticeBoard />;
            case 'resources': return <ResourceRoom user={user} isAdmin={canManageResources(user)} />;
            case 'inbound_analysis':
            case 'inspection_analysis':
            case 'inbound_overview': return <InboundOverview setActiveTab={setActiveTab} readOnly={!!reader} />;
            case 'inbound_suppliers': return <InboundSuppliers />;
            case 'inbound_items': return <InboundItems />;
            case 'inbound_history':
            case 'inbound_records': return <InboundRecords />;
            case 'inbound_status': return <InboundItems initialTab="ncr" />;
            case 'process':
            case 'process_dashboard': return <ProcessInspectionDashboard user={user} isAdmin={isAdmin} />;
            case 'process_by_process': return <ProcessAnalysis />;
            case 'process_by_workplace': return <WorkplaceAnalysis />;
            case 'process_by_equipment': return <EquipmentAnalysis />;
            case 'process_by_model_category': return <ModelCategoryAnalysis />;
            case 'process_history': return <ProcessHistory />;
            case 'final': return <PlaceholderView title="최종검사 현황" icon={CheckCircle} />;
            case 'ncr_create': return isQa ? <NCRCreate user={user} /> : <NCRInbox user={user} />;
            case 'ncr_inbox': return <NCRInbox user={user} targetReportId={ncrInboxTarget} onTargetConsumed={() => setNcrInboxTarget(null)} />;
            case 'ncr_ledger': return <NCRLedger user={user} onProcess={openNcrInInbox} />;
            case 'ncr_legacy': return <NCRLegacy />;
            case 'ncr_dashboard': return <NCRDashboard />;   /* 261126 부적합 현황판(시안 · 더미 데이터 · 전 부서 보기) */
            case 'cert_aalberts': return canSeeCert ? <CertAalberts /> : null;   /* 261218 성적서 관리 > Aalberts 품질보증서 이력(보기 전용 · 품질보증부) */
            case 'approval': return canSeeCert ? <ApprovalReview user={user} /> : null;   /* 261230 승인원 관리(특수품 의뢰서 · MES · 승인도 · PLM · 도면 대조 결과 · 성적서 관리와 같은 조건) */
            case 'dev_notes': return <DevNotes user={user} />;
            case 'suggestions': return <Suggestions user={user} />;
            case 'ai_news': return <AiNews />;   /* 261228 AI NEWS(읽기 전용 · 전 계정) */
            case 'post_approval': return canManagePosts ? <PostApproval user={user} /> : null;
            // v10.2(260830) — useEffect 잠금은 첫 렌더 뒤에 돌므로 한 프레임 마운트가 샌다. post_approval과 같은 2중 방어.
            case 'members': return isAdmin ? <UserManagement members={members} onDeleteMember={onDeleteMember} onEditMember={onEditMember} onAddMember={onAddMember} onRefresh={onRefresh} /> : null;
            case 'settings_home': return isAdmin ? <HomepageSettings /> : null;
            case 'weekly_report': return <WeeklyReport user={user} />;
            case 'weekly_status': return <WeeklyStatus />;
            case 'schedule': return <CalendarView user={user} />;
            default: return <InboundOverview setActiveTab={setActiveTab} readOnly={!!reader} />;
        }
    };

    return (
        <div className="flex min-h-[calc(100vh-64px)] bg-slate-50 pt-16">
            <button
                type="button"
                aria-label={isMenuOpen ? '메뉴 닫기' : '메뉴 열기'}
                aria-expanded={isMenuOpen}
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                className="fixed left-4 top-20 z-50 rounded-lg bg-slate-800 p-2 text-white shadow lg:hidden focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
            >
                {isMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            {/* Sidebar (Dark-Grey Premium Banner) */}
            <aside className={`w-64 bg-[#1e293b] border-r border-[#0f172a]/20 fixed h-full z-40 ${isMenuOpen ? 'block lg:block' : 'hidden lg:block'} overflow-y-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:'none'] [scrollbar-width:'none']`}>
                <div className="p-6">
                    <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">
                        Dashboards
                    </h2>
                    <nav className="space-y-1.5">
                        {/* Main Screen Group */}
                        <div>
                            <button
                                onClick={() => { setActiveTab('home'); setMainExpanded(!mainExpanded); setIsMenuOpen(false); }}
                                className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-semibold rounded-lg transition-all ${['home', 'notices', 'resources', 'dev_notes', 'suggestions', 'ai_news'].includes(activeTab)
                                    ? 'bg-slate-800 text-white border-l-4 border-blue-500'
                                    : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                                    }`}
                            >
                                <div className="flex items-center">
                                    <LayoutDashboard className={`mr-3 h-5 w-5 ${['home', 'notices', 'resources', 'dev_notes', 'suggestions', 'ai_news'].includes(activeTab) ? 'text-blue-400' : 'text-slate-400'}`} />
                                    메인화면
                                </div>
                                <ChevronDown className={`w-4 h-4 transition-transform ${mainExpanded ? 'transform rotate-180' : ''} ${activeTab === 'home' ? 'text-white' : 'text-slate-400'}`} />
                            </button>

                            {mainExpanded && (
                                <div className="mt-1.5 space-y-1.5 pl-6 border-l border-slate-700/50 ml-5">
                                    <button
                                        onClick={() => { setActiveTab('home'); setIsMenuOpen(false); }}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'home' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        대시보드 홈
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('notices')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'notices' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        공지사항
                                    </button>
                                    {can('dev_notes') && (
                                    <button
                                        onClick={() => setActiveTab('dev_notes')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'dev_notes' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        개발자 노트
                                    </button>
                                    )}
                                    <button
                                        onClick={() => setActiveTab('resources')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'resources' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        자료실
                                    </button>
                                    {can('suggestions') && (
                                    <button
                                        onClick={() => setActiveTab('suggestions')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'suggestions' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        건의사항
                                    </button>
                                    )}
                                    <button
                                        onClick={() => { setActiveTab('ai_news'); setIsMenuOpen(false); }}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'ai_news' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        AI NEWS
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* Inbound Inspection Menu Group */}
                        {can('inbound_overview') && (
                        <div>
                            <button
                                onClick={() => setInboundExpanded(!inboundExpanded)}
                                className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-semibold rounded-lg transition-all ${activeTab.startsWith('inbound') ? 'bg-slate-800 text-white border-l-4 border-blue-500' : 'text-slate-300 hover:bg-slate-800/60'}`}
                            >
                                <div className="flex items-center">
                                    <ClipboardCheck className={`mr-3 h-5 w-5 ${activeTab.startsWith('inbound') ? 'text-blue-400' : 'text-slate-400'}`} />
                                    인수검사
                                </div>
                                <ChevronDown className={`w-4 h-4 transition-transform ${inboundExpanded ? 'transform rotate-180' : ''} ${activeTab.startsWith('inbound') ? 'text-white' : 'text-slate-400'}`} />
                            </button>

                            {inboundExpanded && (
                                <div className="mt-1.5 space-y-1.5 pl-6 border-l border-slate-700/50 ml-5">
                                    <button
                                        onClick={() => setActiveTab('inbound_overview')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'inbound_overview' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        대시보드
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('inbound_suppliers')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'inbound_suppliers' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        협력업체
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('inbound_items')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${(activeTab === 'inbound_items' || activeTab === 'inbound_status') ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        품목·부적합 관리
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('inbound_records')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'inbound_records' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        기록·기준
                                    </button>
                                </div>
                            )}
                        </div>
                        )}

                        {/* Process Inspection Menu Group */}
                        {can('process_dashboard') && (
                        <div>
                            <button
                                onClick={() => setProcessExpanded(!processExpanded)}
                                className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-semibold rounded-lg transition-all ${activeTab.includes('process') ? 'bg-slate-800 text-white border-l-4 border-blue-500' : 'text-slate-300 hover:bg-slate-800/60'}`}
                            >
                                <div className="flex items-center">
                                    <Settings className={`mr-3 h-5 w-5 ${activeTab.includes('process') ? 'text-blue-400' : 'text-slate-400'}`} />
                                    공정검사
                                </div>
                                <ChevronDown className={`w-4 h-4 transition-transform ${processExpanded ? 'transform rotate-180' : ''} ${activeTab.includes('process') ? 'text-white' : 'text-slate-400'}`} />
                            </button>

                            {processExpanded && (
                                <div className="mt-1.5 space-y-1.5 pl-6 border-l border-slate-700/50 ml-5">
                                    <button
                                        onClick={() => setActiveTab('process_dashboard')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'process_dashboard' || activeTab === 'process' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        대시보드
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('process_by_process')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'process_by_process' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        공정별 분석현황
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('process_by_workplace')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'process_by_workplace' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        작업장별 분석현황
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('process_by_equipment')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'process_by_equipment' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        설비명별 분석현황
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('process_by_model_category')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'process_by_model_category' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        모델별 분석현황
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('process_history')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'process_history' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        이력 조회 및 등록
                                    </button>
                                </div>
                            )}
                        </div>
                        )}

                        {can('final') && (
                        <button
                            onClick={() => setActiveTab('final')}
                            className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-semibold rounded-lg transition-all ${activeTab === 'final'
                                ? 'bg-slate-800 text-white border-l-4 border-blue-500'
                                : 'text-slate-300 hover:bg-slate-800/60'
                                }`}
                        >
                            <div className="flex items-center">
                                <CheckCircle className={`mr-3 h-5 w-5 ${activeTab === 'final' ? 'text-blue-400' : 'text-slate-400'}`} />
                                최종검사
                            </div>
                        </button>
                        )}

                        {/* NCR (부적합 관리) Menu Group */}
                        <div>
                            <button
                                onClick={() => setNcrExpanded(!ncrExpanded)}
                                className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-semibold rounded-lg transition-all ${activeTab.startsWith('ncr_')
                                    ? 'bg-slate-800 text-white border-l-4 border-blue-500'
                                    : 'text-slate-300 hover:bg-slate-800/60'
                                    }`}
                            >
                                <div className="flex items-center">
                                    <AlertTriangle className={`mr-3 h-5 w-5 ${activeTab.startsWith('ncr_') ? 'text-blue-400' : 'text-slate-400'}`} />
                                    부적합 관리
                                </div>
                                <ChevronDown className={`w-4 h-4 transition-transform ${ncrExpanded ? 'transform rotate-180' : ''} ${activeTab.startsWith('ncr_') ? 'text-white' : 'text-slate-400'}`} />
                            </button>

                            {ncrExpanded && (
                                <div className="mt-1.5 space-y-1.5 pl-6 border-l border-slate-700/50 ml-5">
                                    <button
                                        onClick={() => setActiveTab('ncr_dashboard')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'ncr_dashboard' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        부적합 현황판
                                    </button>
                                    {can('ncr_create') && isQa && (   /* 작성은 품질보증부만 — 아래 renderContent 의 ncr_create 판정과 같다 */
                                        <button
                                            onClick={() => setActiveTab('ncr_create')}
                                            className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'ncr_create' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                        >
                                            보고서 작성
                                        </button>
                                    )}
                                    {can('ncr_inbox') && (
                                    <button
                                        onClick={() => { setActiveTab('ncr_inbox'); setIsMenuOpen(false); }}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'ncr_inbox' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        결재함
                                        {ncrMyTurn > 0 && (
                                            <span className="ml-auto min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center text-[10px] font-bold rounded-full bg-red-500 text-white">
                                                {ncrMyTurn}
                                            </span>
                                        )}
                                    </button>
                                    )}
                                    <button
                                        onClick={() => setActiveTab('ncr_ledger')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'ncr_ledger' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        부적합 대장
                                    </button>
                                    <button
                                        onClick={() => setActiveTab('ncr_legacy')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'ncr_legacy' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        과거 부적합 조회
                                    </button>
                                </div>
                            )}
                        </div>

                        {canSeeCert && (   /* 261218 성적서 관리 — 고객별 하위 탭(첫 탭 Aalberts). 품질보증부만 */
                        <div>
                            <button
                                onClick={() => setCertExpanded(!certExpanded)}
                                className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-semibold rounded-lg transition-colors ${activeTab.startsWith('cert_')
                                    ? 'bg-slate-800 text-white border-l-4 border-blue-500'
                                    : 'text-slate-300 hover:bg-slate-800/60'
                                    }`}
                            >
                                <div className="flex items-center">
                                    <FileText className={`mr-3 h-5 w-5 ${activeTab.startsWith('cert_') ? 'text-blue-400' : 'text-slate-400'}`} />
                                    성적서 관리
                                </div>
                                <ChevronDown className={`w-4 h-4 transition-transform ${certExpanded ? 'transform rotate-180' : ''} ${activeTab.startsWith('cert_') ? 'text-white' : 'text-slate-400'}`} />
                            </button>
                            {certExpanded && (
                                <div className="mt-1.5 space-y-1.5 pl-6 border-l border-slate-700/50 ml-5">
                                    <button
                                        onClick={() => setActiveTab('cert_aalberts')}
                                        className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-colors ${activeTab === 'cert_aalberts' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                    >
                                        Aalberts
                                    </button>
                                </div>
                            )}
                        </div>
                        )}

                        {canSeeCert && (   /* 261230 승인원 관리 — 성적서 관리와 같은 조건(승인된 품질보증부만) */
                            <button
                                onClick={() => setActiveTab('approval')}
                                className={`w-full flex items-center px-3 py-2.5 text-sm font-semibold rounded-lg transition-colors ${activeTab === 'approval'
                                    ? 'bg-slate-800 text-white border-l-4 border-blue-500'
                                    : 'text-slate-300 hover:bg-slate-800/60'
                                    }`}
                            >
                                <Search className={`mr-3 h-5 w-5 ${activeTab === 'approval' ? 'text-blue-400' : 'text-slate-400'}`} />
                                승인원 관리
                            </button>
                        )}

                        {isAdmin && can('members') && (
                            <div>
                                <button
                                    onClick={() => setAdminExpanded(!adminExpanded)}
                                    className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-semibold rounded-lg transition-all ${['members', 'settings_home', 'post_approval'].includes(activeTab)
                                        ? 'bg-slate-800 text-white border-l-4 border-blue-500'
                                        : 'text-slate-300 hover:bg-slate-800/60'
                                        }`}
                                >
                                    <div className="flex items-center">
                                        <Settings className={`mr-3 h-5 w-5 ${['members', 'settings_home', 'post_approval'].includes(activeTab) ? 'text-blue-400' : 'text-slate-400'}`} />
                                        관리자 설정
                                    </div>
                                    <ChevronDown className={`w-4 h-4 transition-transform ${adminExpanded ? 'transform rotate-180' : ''} ${['members', 'settings_home', 'post_approval'].includes(activeTab) ? 'text-white' : 'text-slate-400'}`} />
                                </button>

                                {adminExpanded && (
                                    <div className="mt-1.5 space-y-1.5 pl-6 border-l border-slate-700/50 ml-5">
                                        <button
                                            disabled={!canManagePosts}
                                            onClick={() => setActiveTab('post_approval')}
                                            className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'post_approval' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                        >
                                            게시물 승인 관리
                                        </button>
                                        <button
                                            onClick={() => setActiveTab('members')}
                                            className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'members' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                        >
                                            기존회원관리
                                        </button>
                                        <button
                                            onClick={() => setActiveTab('settings_home')}
                                            className={`w-full flex items-center px-3 py-2 text-xs font-medium rounded-md transition-all ${activeTab === 'settings_home' ? 'text-blue-400 font-bold bg-slate-800/40' : 'text-slate-400 hover:text-white'}`}
                                        >
                                            홈페이지 설정
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}

                        {(can('weekly_report') || can('weekly_status')) && (   /* 261219 경영진에게는 이 묶음에서 주간업무현황만 보인다 */
                        <div className="pt-4 mt-4 border-t border-slate-700/50">
                            <h3 className="px-3 text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">
                                업무 관리
                            </h3>
                            {can('weekly_report') && (
                            <button
                                onClick={() => setActiveTab('weekly_report')}
                                className={`w-full flex items-center px-3 py-2.5 text-sm font-semibold rounded-lg transition-all ${activeTab === 'weekly_report'
                                    ? 'bg-slate-800 text-white border-l-4 border-blue-500'
                                    : 'text-slate-300 hover:bg-slate-800/60'
                                    }`}
                            >
                                <div className="flex items-center">
                                    <FileText className={`mr-3 h-5 w-5 ${activeTab === 'weekly_report' ? 'text-blue-400' : 'text-slate-400'}`} />
                                    주간업무보고
                                </div>
                            </button>
                            )}
                            <button
                                onClick={() => setActiveTab('weekly_status')}
                                className={`w-full flex items-center px-3 py-2.5 text-sm font-semibold rounded-lg transition-all ${activeTab === 'weekly_status'
                                    ? 'bg-slate-800 text-white border-l-4 border-blue-500'
                                    : 'text-slate-300 hover:bg-slate-800/60'
                                    }`}
                            >
                                <div className="flex items-center">
                                    <LayoutDashboard className={`mr-3 h-5 w-5 ${activeTab === 'weekly_status' ? 'text-blue-400' : 'text-slate-400'}`} />
                                    주간업무현황
                                </div>
                            </button>
                            {can('schedule') && (
                            <button
                                onClick={() => setActiveTab('schedule')}
                                className={`w-full flex items-center px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${activeTab === 'schedule'
                                    ? 'bg-primary-50 text-primary-700'
                                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                                    }`}
                            >
                                <div className="flex items-center">
                                    <Activity className={`mr-3 h-5 w-5 ${activeTab === 'schedule' ? 'text-primary-500' : 'text-slate-400'}`} />
                                    일정 (Calendar)
                                </div>
                            </button>
                            )}
                        </div>
                        )}
                    </nav>

                    {/* Additional Menu Section Mockup */}
                    {fullMenu && (   /* 261210 리포트 관리(목업)도 다른 부서 · 열람에는 숨긴다 */
                    <div className="mt-8">
                        <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4">
                            Settings
                        </h2>
                        <nav className="space-y-1">
                            <button className="w-full flex items-center px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 rounded-lg">
                                <FileText className="mr-3 h-5 w-5 text-slate-400" />
                                리포트 관리
                            </button>
                        </nav>
                    </div>
                    )}
                </div>
            </aside>

            {/* Main Content Area */}
            <main className="flex-1 min-w-0 lg:ml-64 p-8 relative">
                {renderContent()}
                <Chatbot />
            </main>

            {/* Login Popup */}
            {showPopup && <Popup onClose={() => setShowPopup(false)} />}
        </div>
    );
};

export default Dashboard;
