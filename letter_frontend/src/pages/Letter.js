import React from 'react';
import Editor from '../components/Editor';
import Chat from '../components/Chat';

const Home = () => {
    return (
    <>
        <h1>AutoLetter</h1>
        <div className="my-4 d-lg-flex d-md-block justify-content-center gap-3">
            <Editor />
            <Chat />
        </div>
    </>

    );
};

export default Home;
