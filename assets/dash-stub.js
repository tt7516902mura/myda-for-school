(function() {
    var _queue = {};
    var proxyFn = function(name) {
        return function() {
            var args = arguments;
            if (window['_impl_' + name]) {
                window['_impl_' + name].apply(null, args);
            } else {
                _queue[name] = _queue[name] || [];
                _queue[name].push(args);
            }
        };
    };
    var fns = [
        'switchPage','doSignOut','createTask','toggleTask','resetTask','deleteTask',
        'addManualTask','openManualModal','closeManualModal','moveMonth','closeDetail','showToast',
        'saveLifeLog','saveNickname','openNotices','closeNotices','addSubject','removeSubject','openDeleteAccount','closeDeleteAccount','doDeleteAccount','setDarkPref','openLifeEditModal','closeLifeEditModal','saveLifeEditModal','setManualMode','updateManualRangePreview','addManualRangeRow','removeManualRangeRow','exportBackupData','cancelBackupExport','handleBackupFileSelect','closeRestoreConfirm','confirmRestoreBackup','addTaskTemplate','removeTaskTemplate','startTaskFromTemplate','sendFeedback','replyFeedback','deleteFeedback','addTodo','toggleTodo','deleteTodo','clearDoneTodos','openTodos','closeTodos','openTemplates','closeTemplates','toggleTemplateEdit','moveTemplate','sortTemplates'
    ];
    fns.forEach(function(n) { window[n] = proxyFn(n); });

    window._registerImpl = function(name, fn) {
        window['_impl_' + name] = fn;
        window[name] = fn;
        if (_queue[name]) {
            _queue[name].forEach(function(args) { fn.apply(null, args); });
            delete _queue[name];
        }
    };
})();
