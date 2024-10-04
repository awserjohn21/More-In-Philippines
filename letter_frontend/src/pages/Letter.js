import React from 'react';
import LetterEditor from '../components/LetterEditor';
import Chat from '../components/Chat';

const Letter = () => {
    return (
    <>
        <h1>AutoLetter</h1>
        <div className="my-4 d-lg-flex d-md-block justify-content-center gap-3">
            <LetterEditor />
            <Chat />
        </div>
    </>

    );
};

export default Letter;
