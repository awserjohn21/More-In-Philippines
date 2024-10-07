import './App.css';
import React from 'react';
import { BrowserRouter as Router, Route, Routes } from 'react-router-dom';

import AppNavBar from './components/AppNavBar';
import GlobalVideoConference from './components/GlobalVideoConference';
import Home from './pages/Home';
import Letter from './pages/Letter';
import { Container } from 'react-bootstrap';

function App() {

    return(
        <Router>
            <Container >
                <AppNavBar />
                <GlobalVideoConference />
                <Routes>
                    <Route path="/"element={<Home />}/>
                    <Route path="/autoletter"element={<Letter />}/>
                </Routes>
            </Container>
        </Router>
    )
}

export default App;