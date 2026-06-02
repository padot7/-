/**
 * Tennis Score Master - Core Application Script
 * 包含网球规则状态机、语音播报系统、数据统计跟踪及历史操作栈（撤销/重做）
 */

// 1. 全局状态对象
let matchState = {
    // 选手信息与实时统计数据
    players: [
        {
            name: "选手 A",
            stats: {
                pointsWon: 0,
                aces: 0,
                doubleFaults: 0,
                winners: 0,
                unforcedErrors: 0,
                servePointsTotal: 0, // 作为发球方进行的总分数（一发尝试数）
                serve1stFaults: 0,   // 一发失误数
                breakPointsOpportunities: 0, // 破发点机会次数
                breakPointsConverted: 0      // 成功破发次数
            }
        },
        {
            name: "选手 B",
            stats: {
                pointsWon: 0,
                aces: 0,
                doubleFaults: 0,
                winners: 0,
                unforcedErrors: 0,
                servePointsTotal: 0,
                serve1stFaults: 0,
                breakPointsOpportunities: 0,
                breakPointsConverted: 0
            }
        }
    ],
    // 规则配置
    rules: {
        setsToWin: 2,         // 几盘两胜（1, 2, 3）
        deuceType: "advantage", // 平分规则: 'advantage'(常规占先), 'no-ad'(无占先金球制)
        finalSetFormat: "standard", // 决胜盘赛制: 'standard'(常规抢七), 'super'(超级抢十), 'advantage-set'(长盘决胜)
        tiebreakAt: 6         // 触发抢七/抢十的局数（通常为6）
    },
    // 赛局实时状态
    server: 0,                // 当前发球方索引 (0 或 1)
    receiver: 1,              // 当前接发球方索引 (1 或 0)
    firstServerOfSet: 0,      // 当前盘的第一局发球方 (用于盘末判断下盘发球权)
    firstServerOfMatch: 0,    // 整场比赛的第一局发球方
    serveState: 1,            // 发球状态：1 表示一发，2 表示二发
    isTiebreak: false,        // 是否处于抢七/抢十状态
    isGameOver: false,        // 比赛是否已结束
    winnerIndex: -1,          // 获胜选手索引 (-1, 0, 1)

    // 实时比分
    scores: {
        points: [0, 0],       // 常规局内小分（0=0, 1=15, 2=30, 3=40, 4=Ad）
        games: [0, 0],        // 当前盘内的局数
        sets: [],             // 已完赛盘的比分历史，形如：[[6, 4], [3, 6]]
        currentSetGames: [0, 0], // 当前盘进行中的局数（为了清晰，与games同步）
        tiebreakPoints: [0, 0]   // 抢七/抢十局内的小分（1, 2, 3...）
    },
    
    // 辅助状态
    voiceEnabled: true,
    voiceLang: "zh-CN",
    activeBreakPointReceiver: -1, // 当前是否存在破发点，-1 表示无，0或1表示接发方有破发点机会

    // 撤销与重做栈
    history: [],
    redoHistory: []
};

// 状态深度拷贝函数
function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
}

// 2. 语音播报模块
const voiceModule = {
    speak: function (text) {
        if (!matchState.voiceEnabled) return;
        
        // 检查 SpeechSynthesis 兼容性
        if (!('speechSynthesis' in window)) {
            console.warn("当前浏览器不支持语音播报");
            return;
        }

        // 取消当前正在进行的播报，防止累积延迟
        window.speechSynthesis.cancel();

        let utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = matchState.voiceLang;
        
        // 尽量匹配对应的本地声音
        let voices = window.speechSynthesis.getVoices();
        let matchedVoice = voices.find(v => v.lang.startsWith(matchState.voiceLang));
        if (matchedVoice) {
            utterance.voice = matchedVoice;
        }

        // 调整语速与音调
        utterance.rate = 1.05; 
        utterance.pitch = 1.0;

        window.speechSynthesis.speak(utterance);
    },

    // 根据当前小分和局数，生成播报文本
    announceScore: function (customAnnouncement = null) {
        if (customAnnouncement) {
            this.speak(customAnnouncement);
            return;
        }

        let p1 = matchState.players[0].name;
        let p2 = matchState.players[1].name;
        
        if (matchState.isGameOver) {
            let winName = matchState.players[matchState.winnerIndex].name;
            if (matchState.voiceLang === "zh-CN") {
                this.speak(`比赛结束。恭喜，${winName}，赢得胜利！`);
            } else {
                this.speak(`Game, set, match. Won by ${winName}. Congratulations!`);
            }
            return;
        }

        // 抢七/抢十播报
        if (matchState.isTiebreak) {
            let tb1 = matchState.scores.tiebreakPoints[0];
            let tb2 = matchState.scores.tiebreakPoints[1];
            let servingPlayer = matchState.players[matchState.server].name;
            
            if (matchState.voiceLang === "zh-CN") {
                if (tb1 === tb2) {
                    this.speak(`${tb1} 平，${servingPlayer}发球`);
                } else {
                    this.speak(`${tb1} 比 ${tb2}，${servingPlayer}发球`);
                }
            } else {
                if (tb1 === tb2) {
                    this.speak(`${tb1} all. ${servingPlayer} to serve.`);
                } else {
                    this.speak(`${tb1}, ${tb2}. ${servingPlayer} to serve.`);
                }
            }
            return;
        }

        // 常规局比分播报
        let pt1 = matchState.scores.points[0];
        let pt2 = matchState.scores.points[1];

        // 转化为网球术语
        const termsZh = ["零", "十五", "三十", "四十", "占先"];
        const termsEn = ["Love", "Fifteen", "Thirty", "Forty", "Advantage"];

        if (matchState.voiceLang === "zh-CN") {
            if (pt1 === 3 && pt2 === 3) {
                this.speak("平分 (Deuce)");
            } else if (pt1 === 4) {
                this.speak(`${p1} 占先 (Advantage ${p1})`);
            } else if (pt2 === 4) {
                this.speak(`${p2} 占先 (Advantage ${p2})`);
            } else if (pt1 === pt2) {
                this.speak(`${termsZh[pt1]}平`);
            } else {
                this.speak(`${termsZh[pt1]} 比 ${termsZh[pt2]}`);
            }
        } else {
            if (pt1 === 3 && pt2 === 3) {
                this.speak("Deuce");
            } else if (pt1 === 4) {
                this.speak(`Advantage ${p1}`);
            } else if (pt2 === 4) {
                this.speak(`Advantage ${p2}`);
            } else if (pt1 === pt2) {
                this.speak(`${termsEn[pt1]} all`);
            } else {
                this.speak(`${termsEn[pt1]}, ${termsEn[pt2]}`);
            }
        }
    }
};

// 预加载声音触发列表，防止 Speech API 异步加载问题
if ('speechSynthesis' in window) {
    window.speechSynthesis.getVoices();
}

// 3. 核心记分与状态更新逻辑
// 保存当前状态至撤销栈
function saveHistory() {
    matchState.history.push(cloneState(matchState));
    matchState.redoHistory = []; // 清空重做栈
    updateUtilityButtons();
}

// 检查是否出现破发点（在常规局中，如果发球方落后，且接发球方差1分赢得该局）
function checkBreakPointOpportunity() {
    if (matchState.isTiebreak || matchState.isGameOver) {
        matchState.activeBreakPointReceiver = -1;
        return;
    }
    
    let ptServer = matchState.scores.points[matchState.server];
    let ptReceiver = matchState.scores.points[matchState.receiver];
    
    // 接发球方处于可能拿下本局的临界状态：
    // 占先制下: receiver是 40-0, 40-15, 40-30, 或者 Ad-receiver
    // 金球制下: receiver是 40-0, 40-15, 40-30, 或者是 40-40
    let isBreakPoint = false;
    
    if (matchState.rules.deuceType === "advantage") {
        if ((ptReceiver === 3 && ptServer < 3) || (ptReceiver === 4)) {
            isBreakPoint = true;
        }
    } else { // no-ad
        if ((ptReceiver === 3 && ptServer < 3) || (ptReceiver === 3 && ptServer === 3)) {
            isBreakPoint = true;
        }
    }
    
    if (isBreakPoint) {
        matchState.activeBreakPointReceiver = matchState.receiver;
    } else {
        matchState.activeBreakPointReceiver = -1;
    }
}

// 记录破发机会统计
function recordBreakPointFaced() {
    if (matchState.activeBreakPointReceiver !== -1) {
        let rec = matchState.activeBreakPointReceiver;
        matchState.players[rec].stats.breakPointsOpportunities++;
    }
}

// 赢得一分的核心入口
function winPoint(playerIndex, extraStat = null) {
    if (matchState.isGameOver) return;
    saveHistory();

    // 记录基本得分统计
    matchState.players[playerIndex].stats.pointsWon++;
    
    // 作为发球方的一发记录逻辑
    if (playerIndex === matchState.server) {
        // 如果发球方直接赢分（没有失误，或者二发赢分）
        // 一发尝试在发球开始时即在 `stats.servePointsTotal` 累加
    }

    if (extraStat) {
        if (extraStat === "ace") {
            matchState.players[playerIndex].stats.aces++;
        } else if (extraStat === "winner") {
            matchState.players[playerIndex].stats.winners++;
        } else if (extraStat === "ue") {
            // UE 是对方失误导致我方得分，playerIndex 是得分者，非受迫失误计在对手身上
            let opponent = 1 - playerIndex;
            matchState.players[opponent].stats.unforcedErrors++;
        }
    }

    // 重置发球状态为一发
    matchState.serveState = 1;

    // 分支 1: 抢七/抢十计分逻辑
    if (matchState.isTiebreak) {
        matchState.scores.tiebreakPoints[playerIndex]++;
        
        let tb1 = matchState.scores.tiebreakPoints[0];
        let tb2 = matchState.scores.tiebreakPoints[1];
        
        // 决胜盘超级抢十判定分，常规抢七判定分
        let pointsToWin = 7;
        let isFinalSet = matchState.scores.sets.length === (matchState.rules.setsToWin - 1);
        if (isFinalSet && matchState.rules.finalSetFormat === "super") {
            pointsToWin = 10;
        }

        // 判定抢七是否结束
        if (Math.max(tb1, tb2) >= pointsToWin && Math.abs(tb1 - tb2) >= 2) {
            // 赢得该局，即赢得该盘！
            winGame(playerIndex);
        } else {
            // 抢七换发球权规则：第1分后换，之后每2分换发球
            let totalPoints = tb1 + tb2;
            
            // 初始抢七的发球方是局数 6-6 时本应发球的人。
            // 我们可以利用 firstServerOfSet 和当时局数之和来推导初始发球方。
            // 简单起见，我们在进入抢七时，已经正确设置了 matchState.server。
            // 下面进行轮换计算：
            let initialServer = (matchState.scores.currentSetGames[0] + matchState.scores.currentSetGames[1]) % 2 === 0 ? 
                                matchState.firstServerOfSet : (1 - matchState.firstServerOfSet);
            let initialReceiver = 1 - initialServer;

            if (totalPoints === 0) {
                matchState.server = initialServer;
            } else {
                let adjusted = totalPoints - 1;
                let turn = Math.floor(adjusted / 2);
                if (turn % 2 === 0) {
                    matchState.server = initialReceiver;
                } else {
                    matchState.server = initialServer;
                }
            }
            matchState.receiver = 1 - matchState.server;

            // 抢七换边判定：双方小分之和为 6 的倍数时换边
            if (totalPoints > 0 && totalPoints % 6 === 0) {
                triggerEndsChange(true); // 抢七换边无休息
            } else {
                voiceModule.announceScore();
            }
        }
        
        // 发球次数累加
        matchState.players[matchState.server].stats.servePointsTotal++;
        checkBreakPointOpportunity();
        updateUI();
        return;
    }

    // 分支 2: 常规局计分逻辑
    recordBreakPointFaced(); // 如果在有破发点时打此分，记录机会

    let pIndex = playerIndex;
    let oIndex = 1 - playerIndex;

    let pScore = matchState.scores.points[pIndex];
    let oScore = matchState.scores.points[oIndex];

    if (matchState.rules.deuceType === "advantage") {
        // 常规占先制规则
        if (pScore === 3 && oScore < 3) {
            // 40 - X 赢球
            // 若此分是接发球方赢下的破发点，记录破发成功
            if (pIndex === matchState.receiver && matchState.activeBreakPointReceiver === pIndex) {
                matchState.players[pIndex].stats.breakPointsConverted++;
            }
            winGame(pIndex);
        } else if (pScore === 3 && oScore === 3) {
            // Deuce 下得1分 -> 占先 (Ad)
            matchState.scores.points[pIndex] = 4; // 4 代表 Ad
        } else if (pScore === 3 && oScore === 4) {
            // 对方 Ad 我方得1分 -> 回到 Deuce
            matchState.scores.points[oIndex] = 3;
        } else if (pScore === 4) {
            // Ad 状态下赢球
            if (pIndex === matchState.receiver && matchState.activeBreakPointReceiver === pIndex) {
                matchState.players[pIndex].stats.breakPointsConverted++;
            }
            winGame(pIndex);
        } else {
            // 0 -> 15 -> 30 -> 40 正常累加
            matchState.scores.points[pIndex]++;
        }
    } else {
        // 无占先金球制规则 (No-Ad)
        if (pScore === 3 && oScore < 3) {
            // 40 - X 赢球
            if (pIndex === matchState.receiver && matchState.activeBreakPointReceiver === pIndex) {
                matchState.players[pIndex].stats.breakPointsConverted++;
            }
            winGame(pIndex);
        } else if (pScore === 3 && oScore === 3) {
            // 40 - 40 决胜分，赢得此分即赢得该局
            if (pIndex === matchState.receiver && matchState.activeBreakPointReceiver === pIndex) {
                matchState.players[pIndex].stats.breakPointsConverted++;
            }
            winGame(pIndex);
        } else {
            matchState.scores.points[pIndex]++;
        }
    }

    // 更新发球局尝试总分
    if (!matchState.isGameOver) {
        matchState.players[matchState.server].stats.servePointsTotal++;
    }

    checkBreakPointOpportunity();
    updateUI();
    
    // 如果没有赢得这一局（即没有触发 winGame 导致重置分数为0），则播报当前分
    if (matchState.scores.points[0] !== 0 || matchState.scores.points[1] !== 0) {
        voiceModule.announceScore();
    }
}

// 赢得一局的核心逻辑
function winGame(playerIndex) {
    matchState.scores.points = [0, 0];
    matchState.scores.games[playerIndex]++;
    matchState.scores.currentSetGames[playerIndex]++;

    let g1 = matchState.scores.currentSetGames[0];
    let g2 = matchState.scores.currentSetGames[1];
    let sumGames = g1 + g2;

    // 播报局末胜出
    let gameWinText = matchState.voiceLang === "zh-CN" ? 
        `局结束。${matchState.players[playerIndex].name}，赢得该局。比分，${g1} 比 ${g2}。` : 
        `Game, ${matchState.players[playerIndex].name}. Score is ${g1}, ${g2}.`;

    // 检查是否赢得该盘
    if (checkSetWin(playerIndex)) {
        return; 
    }

    // 检查是否触发抢七
    let isFinalSet = matchState.scores.sets.length === (matchState.rules.setsToWin - 1);
    let triggerTb = matchState.rules.tiebreakAt;

    if (g1 === triggerTb && g2 === triggerTb) {
        // 决胜盘且长盘决胜制下不打抢七
        if (isFinalSet && matchState.rules.finalSetFormat === "advantage-set") {
            // 继续常规打，必须净胜两局
            matchState.isTiebreak = false;
        } else {
            // 进入抢七/抢十
            matchState.isTiebreak = true;
            matchState.scores.tiebreakPoints = [0, 0];
            voiceModule.announceScore("进入决胜局，抢七。");
        }
    }

    // 换发球权 (常规局结束，发球权轮换)
    matchState.server = 1 - matchState.server;
    matchState.receiver = 1 - matchState.server;

    // 换边判定（单盘内已完赛局数之和为奇数时换边）
    if (!matchState.isTiebreak) {
        if (sumGames % 2 === 1) {
            let isFirstGame = sumGames === 1;
            triggerEndsChange(false, isFirstGame, gameWinText); 
        } else {
            voiceModule.speak(gameWinText);
        }
    }
}

// 检查是否赢得一盘
function checkSetWin(playerIndex) {
    let g1 = matchState.scores.currentSetGames[0];
    let g2 = matchState.scores.currentSetGames[1];
    
    let isFinalSet = matchState.scores.sets.length === (matchState.rules.setsToWin - 1);
    let isAdvantageSet = isFinalSet && matchState.rules.finalSetFormat === "advantage-set";

    let hasWonSet = false;

    if (matchState.isTiebreak) {
        // 抢七/超级抢十获胜者直接夺盘
        hasWonSet = true;
    } else {
        if (isAdvantageSet) {
            // 决胜盘长盘决胜：先赢6局且净胜2局
            if (g1 >= 6 && g2 >= 6) {
                if (Math.abs(g1 - g2) >= 2) {
                    hasWonSet = true;
                }
            } else if (Math.max(g1, g2) >= 6 && Math.abs(g1 - g2) >= 2) {
                hasWonSet = true;
            }
        } else {
            // 常规盘：先赢6局且领先2局，或者抢七获胜
            if (Math.max(g1, g2) >= 6 && Math.abs(g1 - g2) >= 2) {
                hasWonSet = true;
            }
        }
    }

    if (hasWonSet) {
        winSet(playerIndex);
        return true;
    }
    return false;
}

// 赢得一盘的结算逻辑
function winSet(playerIndex) {
    // 归档当前盘分
    let finalGames = [...matchState.scores.currentSetGames];
    matchState.scores.sets.push(finalGames);
    
    // 语音盘末播报
    let setWinner = matchState.players[playerIndex].name;
    let setDetailText = matchState.voiceLang === "zh-CN" ? 
        `盘结束。${setWinner} 赢得该盘。比局数，${finalGames[0]} 比 ${finalGames[1]}。` : 
        `Set, ${setWinner}. Score is ${finalGames[0]} games to ${finalGames[1]}.`;
    
    // 重置盘内局数和抢七状态
    matchState.scores.currentSetGames = [0, 0];
    matchState.scores.games = [0, 0];
    matchState.isTiebreak = false;
    matchState.scores.tiebreakPoints = [0, 0];

    // 计算赢得的总盘数
    let setsWon = [0, 0];
    matchState.scores.sets.forEach(set => {
        if (set[0] > set[1]) setsWon[0]++;
        else setsWon[1]++;
    });

    // 判定比赛是否结束
    if (setsWon[playerIndex] === matchState.rules.setsToWin) {
        matchState.isGameOver = true;
        matchState.winnerIndex = playerIndex;
        voiceModule.speak(setDetailText);
        setTimeout(() => {
            voiceModule.announceScore();
            showGameOverScreen();
        }, 3000);
    } else {
        // 下一盘发球权轮换判定
        // 规则：新一盘的第一局发球方，应当是上一盘最后一局的“接发球方”
        // 也就是紧接着上一局的发球轮换。因为 winGame 已经把发球权轮换了一次，
        // 且抢七中最后一个球打完后发球轮本就该继续轮换。所以直接保持当前 state.server 即可！
        matchState.firstServerOfSet = matchState.server;

        // 盘末必须换边
        triggerEndsChange(false, false, setDetailText + "，双方交换场地。");
    }
}

// 4. 一发失误 (Fault) & 双误管理
function recordServeFault() {
    if (matchState.isGameOver) return;
    saveHistory();

    let sName = matchState.players[matchState.server].name;

    if (matchState.serveState === 1) {
        // 一发失误
        matchState.serveState = 2;
        matchState.players[matchState.server].stats.serve1stFaults++;
        
        let faultText = matchState.voiceLang === "zh-CN" ? "一发失误，二发。" : "Fault. Second serve.";
        voiceModule.speak(faultText);
    } else {
        // 二发失误 -> 双误 (Double Fault)，对方得分
        matchState.players[matchState.server].stats.doubleFaults++;
        let dfText = matchState.voiceLang === "zh-CN" ? "双误，接发球方得分。" : "Double fault. Point to receiver.";
        voiceModule.speak(dfText);
        
        // 对方得分逻辑
        let opponentIndex = 1 - matchState.server;
        
        // 模拟赢分，但防止重复记录二发发球总数（winPoint 会重置为一发）
        winPoint(opponentIndex); 
    }
    updateUI();
}

// 撤销失误（若误点了一发失误，可以一键收回）
function clearFault() {
    if (matchState.serveState === 2) {
        saveHistory();
        matchState.serveState = 1;
        matchState.players[matchState.server].stats.serve1stFaults = Math.max(0, matchState.players[matchState.server].stats.serve1stFaults - 1);
        updateUI();
    }
}

// 5. 换边弹窗与倒计时计时器提醒
let endsChangeTimer = null;
function triggerEndsChange(isTiebreakChange = false, isFirstGame = false, prependVoiceText = "") {
    let alertBanner = document.getElementById("match-alert-banner");
    let alertMsg = document.getElementById("alert-banner-msg");
    let timerDisplay = document.getElementById("alert-timer-display");
    let alertIcon = document.getElementById("alert-banner-icon");

    alertBanner.style.display = "flex";
    alertBanner.className = "alert-banner"; // 重置 class

    let announceText = prependVoiceText;

    if (isTiebreakChange) {
        alertMsg.innerText = "抢七换边！双方请立即交换场地（无休息）";
        timerDisplay.style.display = "none";
        alertIcon.innerText = "🔄";
        announceText += " 抢七换边，交换场地。";
    } else if (isFirstGame) {
        alertMsg.innerText = "首局结束换边！请交换场地（无休息时间）";
        timerDisplay.style.display = "none";
        alertIcon.innerText = "🏃";
        announceText += " 换边，交换场地。";
    } else {
        // 常规休息 90 秒换边
        alertMsg.innerText = "局间休息换边！请交换场地（倒计时 90 秒）";
        alertIcon.innerText = "⏳";
        timerDisplay.style.display = "block";
        announceText += " 换边休息。";
        
        // 启动 90s 倒计时
        startEndsChangeCountdown(90);
    }

    voiceModule.speak(announceText);
    updateUI();
}

function startEndsChangeCountdown(seconds) {
    let timerDisplay = document.getElementById("alert-timer-display");
    if (endsChangeTimer) clearInterval(endsChangeTimer);
    
    let currentSec = seconds;
    timerDisplay.innerText = currentSec;

    endsChangeTimer = setInterval(() => {
        currentSec--;
        timerDisplay.innerText = currentSec;

        if (currentSec <= 0) {
            clearInterval(endsChangeTimer);
            // 倒计时结束，自动隐藏提醒条，并音效/语音提示
            document.getElementById("match-alert-banner").style.display = "none";
            voiceModule.speak("休息时间结束，比赛继续。");
        }
    }, 1000);
}

// 6. 撤销 (Undo) 和重做 (Redo) 事务管理器
function performUndo() {
    if (matchState.history.length === 0) return;
    
    // 暂停倒计时
    if (endsChangeTimer) clearInterval(endsChangeTimer);
    document.getElementById("match-alert-banner").style.display = "none";

    // 当前状态压入重做栈
    matchState.redoHistory.push(cloneState(matchState));
    // 弹出历史状态
    let prevState = matchState.history.pop();
    matchState = prevState;
    
    voiceModule.speak("已撤销");
    updateUI();
    updateUtilityButtons();
}

function performRedo() {
    if (matchState.redoHistory.length === 0) return;

    // 当前状态压入历史栈
    matchState.history.push(cloneState(matchState));
    // 弹出重做状态
    let nextState = matchState.redoHistory.pop();
    matchState = nextState;

    voiceModule.speak("已重做");
    updateUI();
    updateUtilityButtons();
}

function updateUtilityButtons() {
    document.getElementById("undo-btn").disabled = matchState.history.length === 0;
    document.getElementById("redo-btn").disabled = matchState.redoHistory.length === 0;
}

// 7. UI渲染与事件绑定系统
function updateUI() {
    // A. 选手名称同步
    document.getElementById("display-p1-name").innerText = matchState.players[0].name;
    document.getElementById("display-p2-name").innerText = matchState.players[1].name;
    document.getElementById("control-title-p1").innerText = `${matchState.players[0].name} 得分`;
    document.getElementById("control-title-p2").innerText = `${matchState.players[1].name} 得分`;

    // B. 发球权与一二发状态栏渲染
    let rowP1 = document.getElementById("row-p1");
    let rowP2 = document.getElementById("row-p2");
    
    if (matchState.server === 0) {
        rowP1.classList.add("active-serve");
        rowP2.classList.remove("active-serve");
    } else {
        rowP2.classList.add("active-serve");
        rowP1.classList.remove("active-serve");
    }

    let serveStatusText = document.getElementById("serve-status-text");
    let currentServerName = matchState.players[matchState.server].name;
    if (matchState.serveState === 1) {
        serveStatusText.innerText = `${currentServerName} 一发进行中`;
        document.getElementById("clear-fault-btn").style.display = "none";
    } else {
        serveStatusText.innerText = `${currentServerName} 二发 (一发失误)`;
        document.getElementById("clear-fault-btn").style.display = "inline-block";
    }

    // C. 抢七角标与金球选择显示
    let tbBadge = document.getElementById("tiebreak-badge");
    let noadChoiceContainer = document.getElementById("noad-choice-container");
    
    if (matchState.isTiebreak) {
        tbBadge.style.display = "block";
        let isFinalSet = matchState.scores.sets.length === (matchState.rules.setsToWin - 1);
        if (isFinalSet && matchState.rules.finalSetFormat === "super") {
            tbBadge.innerText = "超级抢十 (Super Tiebreak)";
            tbBadge.style.background = "#fbbf24"; // 金色
        } else {
            tbBadge.innerText = "抢七局 (Tiebreak)";
            tbBadge.style.background = "#38bdf8"; // 蓝色
        }
        noadChoiceContainer.style.display = "none";
    } else {
        tbBadge.style.display = "none";
        
        // 金球决胜发球区选择 (当 40-40 且为金球制时显示)
        if (matchState.rules.deuceType === "no-ad" && 
            matchState.scores.points[0] === 3 && 
            matchState.scores.points[1] === 3) {
            noadChoiceContainer.style.display = "flex";
        } else {
            noadChoiceContainer.style.display = "none";
        }
    }

    // D. 盘数历史数据渲染
    renderPastSets();

    // E. 局数渲染
    document.getElementById("games-p1").innerText = matchState.scores.currentSetGames[0];
    document.getElementById("games-p2").innerText = matchState.scores.currentSetGames[1];

    // F. 分数/小分渲染 (常规 0, 15, 30, 40, Ad | 抢七数字)
    let p1PointEl = document.getElementById("points-p1");
    let p2PointEl = document.getElementById("points-p2");

    let prevP1 = p1PointEl.innerText;
    let prevP2 = p2PointEl.innerText;

    if (matchState.isTiebreak) {
        p1PointEl.innerText = matchState.scores.tiebreakPoints[0];
        p2PointEl.innerText = matchState.scores.tiebreakPoints[1];
    } else {
        const terms = ["0", "15", "30", "40", "Ad"];
        p1PointEl.innerText = terms[matchState.scores.points[0]];
        p2PointEl.innerText = terms[matchState.scores.points[1]];
    }

    // 变动动画
    if (prevP1 !== p1PointEl.innerText) {
        p1PointEl.classList.remove("changed");
        void p1PointEl.offsetWidth; // 触发 reflow 刷新 DOM
        p1PointEl.classList.add("changed");
    }
    if (prevP2 !== p2PointEl.innerText) {
        p2PointEl.classList.remove("changed");
        void p2PointEl.offsetWidth;
        p2PointEl.classList.add("changed");
    }

    // G. 同步控制区撤销按钮可用性
    updateUtilityButtons();
}

// 历史盘分渲染
function renderPastSets() {
    let p1SetContainer = document.getElementById("sets-history-p1");
    let p2SetContainer = document.getElementById("sets-history-p2");

    p1SetContainer.innerHTML = "";
    p2SetContainer.innerHTML = "";

    matchState.scores.sets.forEach((set, index) => {
        let span1 = document.createElement("span");
        let span2 = document.createElement("span");

        span1.className = "past-set";
        span2.className = "past-set";

        span1.innerText = set[0];
        span2.innerText = set[1];

        if (set[0] > set[1]) {
            span1.classList.add("winner");
        } else {
            span2.classList.add("winner");
        }

        p1SetContainer.appendChild(span1);
        p2SetContainer.appendChild(span2);
    });
}

// 8. 数据统计模态框更新与同步
function showStatsModal() {
    // 渲染头部盘数比分
    document.getElementById("stats-p1-name").innerText = matchState.players[0].name;
    document.getElementById("stats-p2-name").innerText = matchState.players[1].name;

    let setsWon = [0, 0];
    matchState.scores.sets.forEach(set => {
        if (set[0] > set[1]) setsWon[0]++;
        else setsWon[1]++;
    });
    
    document.getElementById("stats-p1-sets").innerText = setsWon[0];
    document.getElementById("stats-p2-sets").innerText = setsWon[1];

    // 渲染历史具体比分
    let setsListEl = document.getElementById("stats-sets-list");
    setsListEl.innerHTML = "";
    if (matchState.scores.sets.length === 0) {
        setsListEl.innerHTML = "<span>尚未产生完赛盘</span>";
    } else {
        matchState.scores.sets.forEach((set, idx) => {
            let item = document.createElement("span");
            item.innerText = `第 ${idx + 1} 盘: ${set[0]} - ${set[1]}`;
            setsListEl.appendChild(item);
        });
    }

    // 辅助计算一发进球率
    let serveInP1 = "0%";
    let serveInP2 = "0%";
    let valP1 = 0;
    let valP2 = 0;

    if (matchState.players[0].stats.servePointsTotal > 0) {
        valP1 = Math.round(((matchState.players[0].stats.servePointsTotal - matchState.players[0].stats.serve1stFaults) / matchState.players[0].stats.servePointsTotal) * 100);
        serveInP1 = `${valP1}%`;
    }
    if (matchState.players[1].stats.servePointsTotal > 0) {
        valP2 = Math.round(((matchState.players[1].stats.servePointsTotal - matchState.players[1].stats.serve1stFaults) / matchState.players[1].stats.servePointsTotal) * 100);
        serveInP2 = `${valP2}%`;
    }

    // 一发进球率 DOM
    document.getElementById("stat-val-p1-serve1st").innerText = serveInP1;
    document.getElementById("stat-val-p2-serve1st").innerText = serveInP2;
    document.getElementById("stat-bar-p1-serve1st").style.width = `${valP1}%`;
    document.getElementById("stat-bar-p2-serve1st").style.width = `${valP2}%`;

    // 破发率计算
    let p1BreakStr = `${matchState.players[0].stats.breakPointsConverted}/${matchState.players[0].stats.breakPointsOpportunities}`;
    let p2BreakStr = `${matchState.players[1].stats.breakPointsConverted}/${matchState.players[1].stats.breakPointsOpportunities}`;
    document.getElementById("stat-val-p1-break").innerText = p1BreakStr;
    document.getElementById("stat-val-p2-break").innerText = p2BreakStr;
    
    let p1BreakWidth = matchState.players[0].stats.breakPointsOpportunities > 0 ? 
        Math.round((matchState.players[0].stats.breakPointsConverted / matchState.players[0].stats.breakPointsOpportunities) * 100) : 0;
    let p2BreakWidth = matchState.players[1].stats.breakPointsOpportunities > 0 ? 
        Math.round((matchState.players[1].stats.breakPointsConverted / matchState.players[1].stats.breakPointsOpportunities) * 100) : 0;
    
    document.getElementById("stat-bar-p1-break").style.width = `${p1BreakWidth}%`;
    document.getElementById("stat-bar-p2-break").style.width = `${p2BreakWidth}%`;

    // 其他常规条形图对比渲染辅助函数
    function bindStatCompare(p1Key, p2Key, elementPrefix) {
        let val1 = matchState.players[0].stats[p1Key];
        let val2 = matchState.players[1].stats[p2Key];
        
        document.getElementById(`stat-val-p1-${elementPrefix}`).innerText = val1;
        document.getElementById(`stat-val-p2-${elementPrefix}`).innerText = val2;

        let total = val1 + val2;
        let w1 = 50;
        let w2 = 50;
        if (total > 0) {
            w1 = Math.round((val1 / total) * 100);
            w2 = Math.round((val2 / total) * 100);
        } else {
            w1 = 0;
            w2 = 0;
        }

        document.getElementById(`stat-bar-p1-${elementPrefix}`).style.width = `${w1}%`;
        document.getElementById(`stat-bar-p2-${elementPrefix}`).style.width = `${w2}%`;
    }

    bindStatCompare("pointsWon", "pointsWon", "points");
    bindStatCompare("aces", "aces", "aces");
    bindStatCompare("doubleFaults", "doubleFaults", "df");
    bindStatCompare("winners", "winners", "winners");
    bindStatCompare("unforcedErrors", "unforcedErrors", "ue");

    // 显示模态框
    document.getElementById("stats-overlay").classList.add("active");
}

function showGameOverScreen() {
    let winName = matchState.players[matchState.winnerIndex].name;
    document.getElementById("winner-name").innerText = winName;
    document.getElementById("gameover-overlay").classList.add("active");
}

function resetMatch() {
    if (confirm("确定要重置当前比赛并重新开始配置吗？所有当前比分与统计数据均会丢失。")) {
        if (endsChangeTimer) clearInterval(endsChangeTimer);
        
        // 重置状态
        matchState = {
            players: [
                {
                    name: "选手 A",
                    stats: { pointsWon: 0, aces: 0, doubleFaults: 0, winners: 0, unforcedErrors: 0, servePointsTotal: 0, serve1stFaults: 0, breakPointsOpportunities: 0, breakPointsConverted: 0 }
                },
                {
                    name: "选手 B",
                    stats: { pointsWon: 0, aces: 0, doubleFaults: 0, winners: 0, unforcedErrors: 0, servePointsTotal: 0, serve1stFaults: 0, breakPointsOpportunities: 0, breakPointsConverted: 0 }
                }
            ],
            rules: { setsToWin: 2, deuceType: "advantage", finalSetFormat: "standard", tiebreakAt: 6 },
            server: 0, receiver: 1, firstServerOfSet: 0, firstServerOfMatch: 0, serveState: 1, isTiebreak: false, isGameOver: false, winnerIndex: -1,
            scores: { points: [0, 0], games: [0, 0], sets: [], currentSetGames: [0, 0], tiebreakPoints: [0, 0] },
            voiceEnabled: true, voiceLang: "zh-CN", activeBreakPointReceiver: -1,
            history: [], redoHistory: []
        };

        // 视图切换
        document.getElementById("match-view").classList.remove("active");
        document.getElementById("stats-overlay").classList.remove("active");
        document.getElementById("gameover-overlay").classList.remove("active");
        document.getElementById("match-alert-banner").style.display = "none";
        
        document.getElementById("setup-view").classList.add("active");
    }
}

// 9. 事件侦听绑定初始化
document.addEventListener("DOMContentLoaded", () => {
    // 比赛配置页面分段选择 (发球方选择)
    const segmentBtns = document.querySelectorAll("#first-server-select .segment-btn");
    segmentBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            segmentBtns.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
        });
    });

    // 开启/关闭语音播报导致选择框状态变化
    const voiceToggle = document.getElementById("enable-voice");
    const voiceLangGroup = document.getElementById("voice-lang-group");
    voiceToggle.addEventListener("change", () => {
        if (voiceToggle.checked) {
            voiceLangGroup.style.opacity = "1";
            voiceLangGroup.style.pointerEvents = "auto";
        } else {
            voiceLangGroup.style.opacity = "0.4";
            voiceLangGroup.style.pointerEvents = "none";
        }
    });

    // 开始比赛配置表单提交
    const setupForm = document.getElementById("setup-form");
    setupForm.addEventListener("submit", (e) => {
        e.preventDefault();
        
        // 抓取配置数据
        let p1Name = document.getElementById("player1-name").value.trim() || "选手 A";
        let p2Name = document.getElementById("player2-name").value.trim() || "选手 B";
        
        let setsToWin = parseInt(document.getElementById("sets-to-win").value);
        let deuceType = document.getElementById("deuce-rule").value;
        let finalSetFormat = document.getElementById("final-set-rule").value;
        let tiebreakAt = parseInt(document.getElementById("tiebreak-at").value);
        
        let voiceEnabled = document.getElementById("enable-voice").checked;
        let voiceLang = document.getElementById("voice-lang").value;

        // 获取发球方选择
        let activeServerBtn = document.querySelector("#first-server-select .segment-btn.active");
        let initialServer = parseInt(activeServerBtn.getAttribute("data-value"));

        // 更新状态机
        matchState.players[0].name = p1Name;
        matchState.players[1].name = p2Name;
        matchState.rules = { setsToWin, deuceType, finalSetFormat, tiebreakAt };
        
        matchState.server = initialServer;
        matchState.receiver = 1 - initialServer;
        matchState.firstServerOfMatch = initialServer;
        matchState.firstServerOfSet = initialServer;
        
        matchState.voiceEnabled = voiceEnabled;
        matchState.voiceLang = voiceLang;

        // 初始化发球总数（第一分第一球）
        matchState.players[initialServer].stats.servePointsTotal = 1; 

        // 切换视图
        document.getElementById("setup-view").classList.remove("active");
        document.getElementById("match-view").classList.add("active");

        voiceModule.speak("比赛开始。由 " + matchState.players[initialServer].name + " 发球。");

        updateUI();
    });

    // 常规加分操作绑定
    document.getElementById("p1-point-btn").addEventListener("click", () => winPoint(0));
    document.getElementById("p2-point-btn").addEventListener("click", () => winPoint(1));

    // Ace / Winner / UE 技术指标加分绑定
    document.getElementById("p1-ace-btn").addEventListener("click", () => winPoint(0, "ace"));
    document.getElementById("p1-winner-btn").addEventListener("click", () => winPoint(0, "winner"));
    document.getElementById("p1-error-btn").addEventListener("click", () => winPoint(1, "ue")); // 选手A非受迫，即选手B得分

    document.getElementById("p2-ace-btn").addEventListener("click", () => winPoint(1, "ace"));
    document.getElementById("p2-winner-btn").addEventListener("click", () => winPoint(1, "winner"));
    document.getElementById("p2-error-btn").addEventListener("click", () => winPoint(0, "ue")); // 选手B非受迫，即选手A得分

    // 发球一发失误 & 撤销失误
    document.getElementById("serve-fault-btn").addEventListener("click", () => recordServeFault());
    document.getElementById("clear-fault-btn").addEventListener("click", () => clearFault());

    // 撤销与重做
    document.getElementById("undo-btn").addEventListener("click", () => performUndo());
    document.getElementById("redo-btn").addEventListener("click", () => performRedo());

    // 辅助动作绑定
    document.getElementById("reset-match-btn").addEventListener("click", () => resetMatch());
    document.getElementById("stats-toggle-btn").addEventListener("click", () => showStatsModal());
    document.getElementById("stats-close-btn").addEventListener("click", () => {
        document.getElementById("stats-overlay").classList.remove("active");
    });
    document.getElementById("stats-back-btn").addEventListener("click", () => {
        document.getElementById("stats-overlay").classList.remove("active");
    });

    // 换边横幅手动关闭
    document.getElementById("alert-close-btn").addEventListener("click", () => {
        if (endsChangeTimer) clearInterval(endsChangeTimer);
        document.getElementById("match-alert-banner").style.display = "none";
    });

    // 赛后面板操作
    document.getElementById("go-to-stats-btn").addEventListener("click", () => {
        document.getElementById("gameover-overlay").classList.remove("active");
        showStatsModal();
    });
    document.getElementById("restart-new-btn").addEventListener("click", () => {
        document.getElementById("gameover-overlay").classList.remove("active");
        
        // 重置并返回配置
        matchState.scores = { points: [0, 0], games: [0, 0], sets: [], currentSetGames: [0, 0], tiebreakPoints: [0, 0] };
        matchState.isGameOver = false;
        matchState.winnerIndex = -1;
        matchState.history = [];
        matchState.redoHistory = [];
        
        // 清空各项技术统计
        matchState.players.forEach(p => {
            p.stats = { pointsWon: 0, aces: 0, doubleFaults: 0, winners: 0, unforcedErrors: 0, servePointsTotal: 0, serve1stFaults: 0, breakPointsOpportunities: 0, breakPointsConverted: 0 };
        });

        document.getElementById("match-view").classList.remove("active");
        document.getElementById("setup-view").classList.add("active");
    });
});

// 10. 注册 PWA 离线缓存 Service Worker
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js')
            .then(reg => console.log('Service Worker 注册成功，作用域：', reg.scope))
            .catch(err => console.warn('Service Worker 注册失败：', err));
    });
}

