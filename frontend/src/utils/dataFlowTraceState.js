export function createDataFlowTraceState(repositoryId) {
  return {
    repositoryId,
    requestId: 0,
    trace: null,
    errorMsg: '',
    isTracing: false,
  };
}

export function reduceDataFlowTraceState(state, action) {
  switch (action.type) {
    case 'repositoryChanged':
      return {
        ...createDataFlowTraceState(action.repositoryId),
        requestId: action.requestId,
      };

    case 'requestStarted':
      if (action.repositoryId !== state.repositoryId) return state;
      return {
        ...state,
        requestId: action.requestId,
        trace: null,
        errorMsg: '',
        isTracing: true,
      };

    case 'requestSucceeded':
      if (action.repositoryId !== state.repositoryId || action.requestId !== state.requestId) {
        return state;
      }
      if (
        action.responseRepositoryId !== action.repositoryId ||
        action.trace?.repositoryId !== action.repositoryId
      ) {
        return {
          ...state,
          trace: null,
          errorMsg: 'Trace response repository identity did not match the selected repository.',
          isTracing: false,
        };
      }
      return {
        ...state,
        trace: action.trace,
        errorMsg: '',
        isTracing: false,
      };

    case 'requestFailed':
      if (action.repositoryId !== state.repositoryId || action.requestId !== state.requestId) {
        return state;
      }
      return {
        ...state,
        trace: null,
        errorMsg: action.error || 'Failed to trace repository data flow.',
        isTracing: false,
      };

    default:
      return state;
  }
}
