import React from 'react';
import Editor from './Editor';
import Chat from './Chat';

const QuillEditor = () => {
  return (
    <div className="my-4 d-lg-flex d-md-block justify-content-center gap-3">
      <Editor />
      <Chat />
    </div>
  );
};

export default QuillEditor;
